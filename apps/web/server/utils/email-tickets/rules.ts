import { allAddresses, mailHeader, parseAddress, type MailAddress, type ParsedMail } from './mime'

/** What to do with a message before anyone looks at it. Pure: tests/email-tickets.test.ts loads it. */

/** Put on every answer Tenzi emails, with a value only this workspace makes: seeing it come in means a loop. */
export const LOOP_HEADER = 'x-tenzi-origin'

const GMAIL_FORWARDING = 'forwarding-noreply@google.com'

/** A provider asking to confirm that it may forward mail to this address. */
export function isForwardingConfirmation(mail: ParsedMail) {
  if (mail.from?.address === GMAIL_FORWARDING) return true
  return isAutomatic(mail) && /forward/i.test(mail.subject) && /confirm|verif|code/i.test(mail.subject)
}

/** Out-of-office replies, bounces, newsletters and other mail no person wrote to support. */
export function isAutomatic(mail: ParsedMail, envelopeFrom?: string | null) {
  const submitted = mailHeader(mail, 'auto-submitted')?.trim().toLowerCase()
  if (submitted && !submitted.startsWith('no')) return true
  // Not `list`, nor List-Id: a support address that is a Google Group puts both on every customer's message.
  if (/^\s*(bulk|junk|auto[-_]reply)\b/i.test(mailHeader(mail, 'precedence') ?? '')) return true
  if (mailHeader(mail, 'x-autoreply') || mailHeader(mail, 'x-autorespond')) return true
  // One-click unsubscribe: newsletters have it, people don't.
  if (mailHeader(mail, 'list-unsubscribe-post')) return true
  if (envelopeFrom === '' || envelopeFrom === '<>' || mailHeader(mail, 'return-path')?.trim() === '<>') return true
  return /^(mailer-daemon|postmaster|bounces?)([+-].*)?@/.test(mail.from?.address ?? '')
}

/** Marked as spam by the mail service that received it. */
export function isMarkedSpam(mail: ParsedMail) {
  if (/^\s*yes\b/i.test(mailHeader(mail, 'x-spam-flag') ?? '')) return true
  if (/^\s*yes\b/i.test(mailHeader(mail, 'x-spam-status') ?? '')) return true
  return /^\s*spam\b/i.test(mailHeader(mail, 'x-ms-exchange-organization-spam') ?? '')
}

/**
 * Who the message is from, and so who gets the answer: the person behind a Google Group, else Reply-To (contact forms
 * send as the website and put the visitor there), else From. One address for both, so nobody can have an answer meant
 * for someone else sent to themselves.
 */
export function senderOf(mail: ParsedMail): MailAddress | null {
  const other = parseAddress(mailHeader(mail, 'x-original-from') ?? mailHeader(mail, 'reply-to') ?? '')
  if (!other || other.address === mail.from?.address) return mail.from
  return other
}

/**
 * The Authentication-Results the receiving server added: those above the first Received header. Anything below it was
 * already in the message when it arrived, so the sender may have written it. None without a Received header.
 */
function receiverResults(mail: ParsedMail) {
  const top = mail.headers.findIndex(([name]) => name === 'received')
  if (top < 0) return []
  return mail.headers
    .slice(0, top)
    .filter(([name]) => name === 'authentication-results')
    .map(([, value]) => value)
}

/**
 * Whether the sender's address is in doubt. It is verified only when the receiving server says the From domain sent
 * this (DMARC passed, and nothing it added says it failed) and the address answers go to is that same From.
 */
export function senderUnverified(mail: ParsedMail) {
  const results = receiverResults(mail)
  const passed =
    results.some((value) => /\bdmarc\s*=\s*pass\b/i.test(value)) &&
    !results.some((value) => /\bdmarc\s*=\s*(?!pass\b)\w/i.test(value))
  return !passed || senderOf(mail)?.address !== mail.from?.address
}

/**
 * Whether the message comes from this workspace itself: its sender (who answers would go to) is the inbound address
 * or Tenzi's own From. Only the sender counts: a Google Group or contact form may send as the support address while
 * the customer is in X-Original-From or Reply-To.
 */
export function fromOwnAddress(sender: MailAddress, own: (string | null | undefined)[]) {
  const mine = own.filter((a): a is string => !!a).map(withoutTag)
  return mine.includes(withoutTag(sender.address))
}

/** A blocked sender: a listed address, or any address at a listed `@domain`. Entries are lower case. */
export function isBlockedSender(address: string, blocked: string[]) {
  const bare = withoutTag(address)
  const domain = bare.slice(bare.lastIndexOf('@'))
  return blocked.some((entry) => entry === bare || entry === domain)
}

/**
 * Who a message on a ticket speaks as. The reporter, when the sender is the address the ticket was opened from and the
 * reporter is still outside the team; else the guest kept for the sender's address. Never an account on the team, and
 * never a registered account found by its email: sign-up doesn't prove the address, so it could be someone else's.
 */
export function emailAuthor(input: { reporter: { internal: boolean } | null; isContact: boolean }) {
  return input.isContact && input.reporter && !input.reporter.internal ? 'reporter' : 'guest'
}

/**
 * Whether a new comment is emailed to the person who opened the ticket by email: a public reply by someone on the
 * team, written by a person. Automations (rules and AI) never send email to a customer, so a forged sender can't make
 * Tenzi write to someone, and two help desks can't answer each other forever.
 */
export function emailsComment(input: { internal: boolean; teamAuthor: boolean; automated: boolean }) {
  return !input.internal && input.teamAuthor && !input.automated
}

/**
 * People to notify about a comment, split by whether the notification may be copied by email: the reporter's isn't
 * when the comment itself was emailed to them.
 */
export function emailCopies(userIds: string[], reporterId: string | null, emailed: boolean) {
  const skip = (id: string) => emailed && id === reporterId
  return { copied: userIds.filter((id) => !skip(id)), uncopied: userIds.filter(skip) }
}

/** A failure that may pass: no HTTP status (a crash, a lost connection), a timeout, a limit, or a server error. */
export function isTemporaryFailure(status: number | undefined) {
  return status === undefined || status === 408 || status === 429 || status >= 500
}

/** Attempts in a row for a message Email Routing hands over, and the pause before each retry. */
export const ROUTING_RETRY_MS = [1000, 4000]

/**
 * What to do after an attempt to receive a message from Cloudflare Email Routing, which can't be asked to deliver it
 * again later: done; try again shortly; keep it and try again hourly (`hold`); or refuse it (a permanent SMTP error the
 * sender sees) when it can never be received.
 */
export function routingStep(status: number | null | undefined, attempt: number) {
  if (status === null) return 'done'
  if (!isTemporaryFailure(status)) return 'reject'
  return attempt < ROUTING_RETRY_MS.length ? 'retry' : 'hold'
}

/**
 * The addresses to erase when an account is deleted: those of the email contacts it owns. Not the account's own email,
 * which sign-up doesn't verify: deleting an account registered with someone else's address mustn't erase their mail.
 */
export function addressesToForget(contacts: { address: string }[], _account: { email: string | null }) {
  return [...new Set(contacts.map((c) => c.address))]
}

/**
 * Sends a message, then logs it. Only a failure to send counts as failed: a message that went out but couldn't be
 * logged mustn't tell anyone it wasn't sent, or they would send it again.
 */
export async function sendThenLog<T>(steps: {
  send: () => Promise<T>
  sent: (result: T) => Promise<unknown>
  failed: (error: unknown) => Promise<unknown>
  unlogged: (error: unknown) => void
}) {
  let result: T
  try {
    result = await steps.send()
  } catch (error) {
    await steps.failed(error)
    return false
  }
  await steps.sent(result).catch(steps.unlogged)
  return true
}

/**
 * What to do with a message whose key is already taken: a finished one is a duplicate; one still being read may yet
 * fail, so the service is asked to deliver it again later rather than told it arrived.
 */
export function claimTaken(outcome: string) {
  return outcome === 'receiving' ? 'retry-later' : 'duplicate'
}

/** Every address the message was delivered to, the envelope's first. */
export function recipients(mail: ParsedMail, envelopeTo?: string | null) {
  const names = ['delivered-to', 'x-original-to', 'x-forwarded-to', 'envelope-to', 'to', 'cc']
  const values = mail.headers.filter(([name]) => names.includes(name)).map(([, value]) => value)
  return [...new Set([envelopeTo ?? '', ...values].flatMap(allAddresses))]
}

/** `support+anything@in.example.com` → `support@in.example.com`. */
export function withoutTag(address: string) {
  return address.toLowerCase().replace(/\+[^@]*(?=@)/, '')
}

export const REPLY_TAG = /^[^@]+\+t(\d{1,12})-([0-9a-f]{20})@/

/** The name to show for a sender, or null when it is empty or looks like an address. */
export function senderName(name: string) {
  const clean = name
    // oxlint-disable-next-line no-control-regex -- control and direction characters can disguise a name
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim()
  return clean && !clean.includes('@') ? clean : null
}
