import type { H3Event } from 'h3'
import { and, eq, inArray, isNotNull, lt } from 'drizzle-orm'
import { ulid } from 'ulid'
import { db, schema } from 'hub:db'

/**
 * A message that arrived by email becomes a ticket, a reply, or a line in the log. It only ever adds: nothing here
 * sends anything back to the sender, and a sender is never treated as someone on the team.
 */
const log = useLogger('email-tickets')

/** Mail services stop at 25 to 35 MB; this also has to fit in a Worker's memory while it is read. */
export const MAX_MESSAGE_BYTES = 25 * 1024 * 1024
const MAX_TEXT = 10_000
/** Pictures inside a message under this size are signature logos and tracking pixels. */
const SMALL_INLINE_BYTES = 10 * 1024
/** A message still being read after this long was interrupted, so a redelivery may start over. */
const STALLED_MS = 5 * 60_000

const LIMITS = {
  /** All mail together. Over it, the service is asked to deliver again later. */
  all: { limit: 300, windowMs: 10 * 60_000 },
  /** For one sender. Over it, messages are ignored and logged. */
  ticket: { limit: 10, windowMs: 60 * 60_000 },
  reply: { limit: 30, windowMs: 10 * 60_000 },
} as const

export interface InboundMessage {
  raw: Uint8Array
  /** The SMTP envelope, when the service passes it on. */
  to?: string | null
  from?: string | null
}

export interface InboundResult {
  outcome: string
  ticketId?: number
}

/**
 * `limitAll: false` skips the limit on all mail together: for Cloudflare Email Routing, which limits mail itself and
 * can't be asked to deliver again later (plugins/inbound-email.ts).
 */
export async function receiveEmail(
  event: H3Event,
  message: InboundMessage,
  options: { limitAll?: boolean } = {},
): Promise<InboundResult> {
  const config = await emailTicketsConfig(event)
  if (!config.enabled) throw createError({ status: 404, message: 'Email tickets are off' })
  if (message.raw.byteLength > MAX_MESSAGE_BYTES)
    throw createError({ status: 413, message: 'The message is too large' })
  if (options.limitAll !== false) await limitAttempts(event, [{ key: 'email:all', ...LIMITS.all }])

  const mail = await parseMail(message.raw).catch(() => {
    throw createError({ status: 422, message: 'The message can’t be read' })
  })
  const sender = senderOf(mail)
  const claim = await claimMessage(mail, sender?.address ?? '', message.raw)
  if (claim === 'duplicate') return { outcome: 'duplicate' }
  if (claim === 'retry-later') {
    // The same message is still being read: it may yet fail, so this delivery mustn't count as done.
    setResponseHeader(event, 'Retry-After', 60)
    throw createError({ status: 503, message: 'The same message is still being received. Try again later.' })
  }
  try {
    const result = await handle(event, config, mail, sender, message)
    await db
      .update(schema.emailMessages)
      .set({
        outcome: result.outcome,
        ticketId: result.ticketId ?? null,
        commentId: result.commentId ?? null,
        text: result.text ?? null,
      })
      .where(eq(schema.emailMessages.id, claim.id))
    // The team sees the address on the ticket only once the message is linked to it, so tell them after that.
    await result.announce?.()
    log.info('message received', { outcome: result.outcome, ticketId: result.ticketId })
    return { outcome: result.outcome, ticketId: result.ticketId }
  } catch (error) {
    // Forget it, so the service can deliver it again.
    await db
      .delete(schema.emailMessages)
      .where(and(eq(schema.emailMessages.id, claim.id), eq(schema.emailMessages.outcome, 'receiving')))
    throw error
  }
}

/**
 * Records the message. When its key is taken: `duplicate` once it was handled, `retry-later` while another delivery
 * of it is still being read (a stalled one is forgotten first).
 */
async function claimMessage(mail: ParsedMail, address: string, raw: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw as Uint8Array<ArrayBuffer>))
  const identity = mail.messageId
    ? `${mail.messageId} ${address}`
    : Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  const key = await sha256(identity)
  await db
    .delete(schema.emailMessages)
    .where(
      and(
        eq(schema.emailMessages.key, key),
        eq(schema.emailMessages.outcome, 'receiving'),
        lt(schema.emailMessages.createdAt, new Date(Date.now() - STALLED_MS)),
      ),
    )
  const [row] = await db
    .insert(schema.emailMessages)
    .values({
      key,
      direction: 'in',
      messageId: mail.messageId,
      address,
      subject: mail.subject.slice(0, 300),
      outcome: 'receiving',
      unverified: senderUnverified(mail),
    })
    .onConflictDoNothing()
    .returning({ id: schema.emailMessages.id })
  if (row) return row
  const taken = await db.query.emailMessages.findFirst({
    where: eq(schema.emailMessages.key, key),
    columns: { outcome: true },
  })
  // Gone in between: the other delivery failed and let go of it.
  return taken ? claimTaken(taken.outcome) : 'retry-later'
}

interface Handled {
  outcome: string
  ticketId?: number
  commentId?: number
  text?: string
  announce?: () => Promise<unknown>
}

async function handle(
  event: H3Event,
  config: Awaited<ReturnType<typeof emailTicketsConfig>>,
  mail: ParsedMail,
  sender: MailAddress | null,
  message: InboundMessage,
): Promise<Handled> {
  if (mailHeader(mail, LOOP_HEADER) === (await loopToken())) return { outcome: 'loop' }
  if (isForwardingConfirmation(mail)) return { outcome: 'confirmation', text: bodyText(mail).slice(0, 4000) }
  if (!sender) return { outcome: isAutomatic(mail, message.from) ? 'automatic' : 'unreadable' }
  const ownFrom = parseAddress((await mailConfig(event)).from)?.address
  if (fromOwnAddress(sender, [config.address, ownFrom])) return { outcome: 'loop' }
  if (isAutomatic(mail, message.from)) return { outcome: 'automatic' }
  if (isMarkedSpam(mail)) return { outcome: 'spam' }
  if (isBlockedSender(sender.address, config.settings.blocked)) return { outcome: 'blocked' }

  const existing = await findTicket(mail, sender.address, message.to)
  const who = await emailKey(sender.address)
  const rule = existing ? LIMITS.reply : LIMITS.ticket
  const { allowed } = await hitRateLimits([{ key: `email:${existing ? 'reply' : 'ticket'}:${who}`, ...rule }])
  if (!allowed) return { outcome: 'limited' }

  // The person the ticket is with writes as its reporter; anyone else holding the reply address as themselves.
  const contact = existing && (await ticketEmail(existing))
  const isContact = !!contact && contact.address === sender.address && !!existing!.creatorId
  const reporter = isContact
    ? await db.query.users.findFirst({ where: eq(schema.users.id, existing!.creatorId!) })
    : undefined
  const author =
    emailAuthor({ reporter: reporter ? { internal: isInternal(reporter) } : null, isContact }) === 'reporter'
      ? reporter
      : await senderAccount(sender)
  if (!author || author.suspendedAt) return { outcome: 'blocked' }
  const by = toPublicUser(author)
  setEventActor(event, { type: 'user', id: by.id, name: by.name })
  return existing ? addReply(event, mail, existing, by) : openTicket(event, mail, by)
}

/** The ticket a message answers. */
async function findTicket(mail: ParsedMail, sender: string, envelopeTo?: string | null) {
  for (const address of recipients(mail, envelopeTo)) {
    const id = await ticketFromReplyAddress(address)
    const ticket = id && (await db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) }))
    if (ticket) return ticket
  }
  if (!mail.references.length) return null
  // Without the signed address the sender could be anyone, so the thread only counts for the ticket's own person.
  const known = await db
    .select({ ticketId: schema.emailMessages.ticketId })
    .from(schema.emailMessages)
    .where(and(inArray(schema.emailMessages.messageId, mail.references), isNotNull(schema.emailMessages.ticketId)))
    .limit(20)
  for (const id of new Set(known.map((row) => row.ticketId!))) {
    const ticket = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) })
    if (ticket && (await ticketEmail(ticket))?.address === sender) return ticket
  }
  return null
}

/**
 * The guest kept for an address, made on its first message. Never a registered account with that email, which sign-up
 * doesn't verify, and so never a teammate either.
 */
async function senderAccount(sender: MailAddress) {
  const find = async () => {
    const contact = await db.query.emailContacts.findFirst({ where: eq(schema.emailContacts.address, sender.address) })
    return contact && db.query.users.findFirst({ where: eq(schema.users.id, contact.userId) })
  }
  const known = await find()
  if (known) return known
  const [guest] = await db
    .insert(schema.users)
    .values({ id: ulid(), isGuest: true, role: 'external', displayName: senderName(sender.name) })
    .returning()
  const [added] = await db
    .insert(schema.emailContacts)
    .values({ address: sender.address, userId: guest!.id })
    .onConflictDoNothing()
    .returning()
  if (added) return guest!
  // Two first messages at once: the other one won.
  await db.delete(schema.users).where(eq(schema.users.id, guest!.id))
  return find()
}

function bodyText(mail: ParsedMail) {
  return (mail.text || htmlToText(mail.html)).trim()
}

/** The text and files to save, within the limits everything else in Tenzi has. */
function contentOf(mail: ParsedMail, text: string, sentence: string) {
  const files = mail.files
    .filter((f) => !(f.inline && f.contentType.startsWith('image/') && f.bytes.length < SMALL_INLINE_BYTES))
    .map((f) => new File([f.bytes], f.name.slice(-200), { type: f.contentType }))
  const kept = files.filter((f) => f.size <= UPLOAD_LIMITS.maxBytes)
  let body = text
  if (body.length > MAX_TEXT) {
    kept.unshift(new File([text], 'message.txt', { type: 'text/plain' }))
    body = `${text.slice(0, MAX_TEXT - 200).trimEnd()}…\n\n_The whole message is in message.txt._`
  }
  const saved = kept.slice(0, UPLOAD_LIMITS.maxFiles)
  const lost = files.length + (kept.length > files.length ? 1 : 0) - saved.length
  const note = lost > 0 ? `_${lost} more ${lost === 1 ? 'file was' : 'files were'} attached to the email._` : ''
  return {
    body: [body.slice(0, MAX_TEXT - 100) || (saved.length ? '' : sentence), note].filter(Boolean).join('\n\n'),
    files: saved,
  }
}

/** Saves the files; when that isn't possible (a full plan), the message still counts and says so. */
async function saveFiles(
  folder: string,
  files: File[],
  owner: { ticketId: number } | { commentId: number },
  by: string,
) {
  if (!files.length) return true
  try {
    await storeAttachments(folder, files, owner, by)
    return true
  } catch (error) {
    log.warn('attachments not saved', error instanceof Error ? error.message : String(error))
    return false
  }
}
const FILES_LOST = '_The files attached to the email couldn’t be saved._'

async function openTicket(event: H3Event, mail: ParsedMail, by: PublicUser): Promise<Handled> {
  const { body, files } = contentOf(mail, bodyText(mail), '_The email had no text._')
  let [ticket] = await db
    .insert(schema.tickets)
    .values({
      reference: ulid(),
      title: ticketTitleFrom(mail.subject) ?? (body ? null : 'Email without a subject'),
      info: body,
      creatorId: by.id,
    })
    .returning()
  if (!(await saveFiles(`tickets/${ticket!.reference}`, files, { ticketId: ticket!.id }, by.id))) {
    ;[ticket] = await db
      .update(schema.tickets)
      .set({ info: [body, FILES_LOST].filter(Boolean).join('\n\n') })
      .where(eq(schema.tickets.id, ticket!.id))
      .returning()
  }
  await watchTicket(ticket!.id, by.id)
  return {
    outcome: 'ticket',
    ticketId: ticket!.id,
    announce: async () => {
      await broadcastTicket(event, ticket!, 'ticket.created')
      await notifyNewTicket(event, ticket!, by, { via: 'email' })
    },
  }
}

async function addReply(
  event: H3Event,
  mail: ParsedMail,
  ticket: typeof schema.tickets.$inferSelect,
  by: PublicUser,
): Promise<Handled> {
  const { body, files } = contentOf(mail, stripQuoted(bodyText(mail)), '_The email had no text._')
  let [comment] = await db.insert(schema.comments).values({ ticketId: ticket.id, authorId: by.id, body }).returning()
  const folder = `tickets/${ticket.reference}/comments/${comment!.id}`
  if (!(await saveFiles(folder, files, { commentId: comment!.id }, by.id))) {
    ;[comment] = await db
      .update(schema.comments)
      .set({ body: [body, FILES_LOST].filter(Boolean).join('\n\n') })
      .where(eq(schema.comments.id, comment!.id))
      .returning()
  }
  return {
    outcome: 'reply',
    ticketId: ticket.id,
    commentId: comment!.id,
    announce: () => announceTicketComment(event, { ticket, comment: comment!, author: by, mentions: [] }),
  }
}
