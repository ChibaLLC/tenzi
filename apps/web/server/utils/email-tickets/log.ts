import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { db, schema } from 'hub:db'

/** The log of messages, and what tickets and comments show from it. Everything here is for the team only. */
const KEEP_DAYS = 30

export async function commentEmails(commentIds: number[]) {
  const map = new Map<number, TicketEmailDTO>()
  if (!commentIds.length) return map
  const rows = await db
    .select({
      commentId: schema.emailMessages.commentId,
      address: schema.emailMessages.address,
      unverified: schema.emailMessages.unverified,
    })
    .from(schema.emailMessages)
    .where(and(eq(schema.emailMessages.direction, 'in'), inList(schema.emailMessages.commentId, commentIds)))
  for (const row of rows) map.set(row.commentId!, { address: row.address, unverified: row.unverified })
  return map
}

/** Who opened the ticket by email. Null for other tickets, and once that person is gone. */
export async function ticketEmail(ticket: { id: number; creatorId: string | null }): Promise<TicketEmailDTO | null> {
  if (!ticket.creatorId) return null
  const row = await db.query.emailMessages.findFirst({
    where: and(eq(schema.emailMessages.ticketId, ticket.id), eq(schema.emailMessages.outcome, 'ticket')),
    columns: { address: true, unverified: true },
  })
  return row?.address ? row : null
}

/** Messages that belong to no ticket (ignored ones, confirmations) go after a month. */
export async function pruneEmailMessages() {
  await db
    .delete(schema.emailMessages)
    .where(
      and(
        isNull(schema.emailMessages.ticketId),
        lt(schema.emailMessages.createdAt, new Date(Date.now() - KEEP_DAYS * 86_400_000)),
      ),
    )
}

/**
 * Deleting an account: the addresses it wrote from and their subjects leave the log; tickets that stay can no longer be
 * answered by email. Only the guest kept for an address owns it: a registered account's email isn't verified, so
 * deleting one never erases someone else's messages.
 */
export async function forgetEmailAddresses(user: { id: string; email: string | null }) {
  const contacts = await db
    .delete(schema.emailContacts)
    .where(eq(schema.emailContacts.userId, user.id))
    .returning({ address: schema.emailContacts.address })
  const addresses = addressesToForget(contacts, user)
  if (!addresses.length) return
  await db
    .update(schema.emailMessages)
    .set({ address: '', subject: '', messageId: null, text: null })
    .where(or(...addresses.map((address) => eq(schema.emailMessages.address, address))))
}
