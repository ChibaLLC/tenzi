import type { H3Event } from 'h3'
import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { blob } from 'hub:blob'
import { db, schema } from 'hub:db'
import { ulid } from 'ulid'

const log = useLogger('email-tickets')

/** Files up to this much in total go with the message; mail services refuse large ones, so the rest become links. */
const ATTACH_BYTES = 3 * 1024 * 1024
const FILE_LINK_DAYS = 30

interface Reply {
  ticket: typeof schema.tickets.$inferSelect
  comment: typeof schema.comments.$inferSelect
  author: { id: string; name: string }
}

/**
 * Emails the team's public reply to the person who opened the ticket by email. Answers whether it will be sent (false:
 * not an email ticket, turned off, or Tenzi can't send email); the sending itself happens after the response.
 */
export async function emailTicketReply(event: H3Event, reply: Reply) {
  const contact = await ticketEmail(reply.ticket)
  if (!contact) return false
  const [inbound, mail, creator] = await Promise.all([
    emailTicketsConfig(event),
    mailConfig(event),
    db.query.users.findFirst({
      where: eq(schema.users.id, reply.ticket.creatorId!),
      columns: { id: true, suspendedAt: true },
    }),
  ])
  if (!inbound.enabled || !mail.from || mail.transport === 'none' || !creator || creator.suspendedAt) return false
  event.waitUntil(
    send(event, reply, contact.address, inbound.address, creator.id).catch((error) =>
      log.error('reply not logged', error instanceof Error ? error.message : String(error)),
    ),
  )
  return true
}

async function send(event: H3Event, { ticket, comment, author }: Reply, to: string, inbound: string, readerId: string) {
  const files = await db.select().from(schema.attachments).where(eq(schema.attachments.commentId, comment.id))
  const attachments: MailAttachment[] = []
  const links: { name: string; url: string }[] = []
  let room = ATTACH_BYTES
  for (const file of files) {
    const stored = (file.size ?? Infinity) <= room ? await blob.get(file.pathname) : null
    if (stored) {
      room -= file.size!
      attachments.push({
        filename: file.name,
        contentType: file.contentType ?? 'application/octet-stream',
        content: await stored.arrayBuffer(),
      })
    } else {
      const url = await fileLinkUrl(event, file, readerId, FILE_LINK_DAYS * 86_400_000)
      links.push({ name: file.name, url })
    }
  }

  const thread = await db
    .select({ messageId: schema.emailMessages.messageId })
    .from(schema.emailMessages)
    .where(and(eq(schema.emailMessages.ticketId, ticket.id), isNotNull(schema.emailMessages.messageId)))
    .orderBy(desc(schema.emailMessages.id))
    .limit(10)
  const ids = thread.map((row) => row.messageId!)
  const subject = `Re: ${ticketTitle(ticket)}`
  const entry = {
    key: ulid(),
    direction: 'out' as const,
    address: to,
    subject,
    ticketId: ticket.id,
    commentId: comment.id,
  }
  await sendThenLog({
    send: async () => {
      const sent = await deliverMail(event, {
        to,
        subject,
        replyTo: await replyAddress(inbound, ticket.id),
        headers: {
          [LOOP_HEADER]: await loopToken(),
          ...(ids.length && { 'In-Reply-To': ids[0]!, References: ids.toReversed().join(' ') }),
        },
        attachments,
        ...(await ticketReplyMail({ author: author.name, body: comment.body, files: links })),
      })
      if (!sent) throw new Error('email is not set up')
      return sent
    },
    sent: async (sent) => {
      const messageId = sent.messageId && `<${sent.messageId.replace(/[<>\s]/g, '')}>`
      await db.insert(schema.emailMessages).values({ ...entry, messageId, outcome: 'sent' })
    },
    failed: async (error) => {
      log.error('reply not sent', {
        ticketId: ticket.id,
        error: error instanceof Error ? error.message : String(error),
      })
      await db.insert(schema.emailMessages).values({ ...entry, outcome: 'failed' })
      await notify(event, author.id, {
        type: 'comment',
        message: `Your reply on ${quotedTitle(ticket)} could not be emailed to the customer`,
        link: ticketLink(ticket, comment.id),
      })
    },
    unlogged: (error) =>
      log.error('reply sent but not logged', {
        ticketId: ticket.id,
        error: error instanceof Error ? error.message : String(error),
      }),
  })
}
