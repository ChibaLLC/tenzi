import { and, eq } from 'drizzle-orm'
import { ulid } from 'ulid'
import { z } from 'zod'
import { db, schema } from 'hub:db'
import { eligibleRequester } from '../../utils/ticket/requester'

export const fields = z.object({
  title: z.string({ error: 'Give the ticket a title' }).trim().min(1, 'Give the ticket a title').max(140, 'Keep the title under 140 characters'),
  info: z.string({ error: 'Describe the problem' }).trim().min(1, 'Describe the problem').max(10_000, 'Keep the description under 10,000 characters'),
  urgency: z.enum(TICKET_URGENCIES).default('Default'),
  /** Staff may publish straight away, e.g. a known-issue post or an announcement. */
  visibility: z.enum(TICKET_VISIBILITIES).default('private'),
})

const requesterField = z.string().min(1).max(64)

export default defineEventHandler(async (event) => {
  const user = await withFreshRole(await ensureUser(event))
  await limitOutsidePosting(event, user, 'ticket')
  const { files, text, form } = await readMultipart(event)

  const input = parseFormFields(fields, { title: text('title'), info: text('info'), urgency: text('urgency') || undefined, visibility: text('visibility') || undefined })
  if (input.visibility === 'public' && !ticketAccess.manage(user)) {
    throw createError({ status: 403, message: 'Only the support team can publish tickets' })
  }

  let requesterId = user.id
  if (form.has('requesterId')) {
    if (!ticketAccess.manage(user) || event.context.apiScopes) {
      throw createError({ status: 403, message: 'Only staff can select a requester in the signed-in app' })
    }
    const values = form.getAll('requesterId')
    const { requesterId: selected } = parseFormFields(z.object({ requesterId: requesterField }), {
      requesterId: values.length === 1 ? values[0] : undefined,
    })
    if (input.visibility === 'public') throw createError({ status: 400, message: 'Open a ticket for a requester privately first' })
    const requester = await db.query.users.findFirst({
      where: and(eq(schema.users.id, selected), eligibleRequester()), columns: { id: true },
    })
    if (!requester) throw createError({ status: 404, message: 'Requester not found' })
    requesterId = requester.id
  }

  const now = new Date()
  const [ticket] = await db
    .insert(schema.tickets)
    .values({
      reference: ulid(),
      title: input.title,
      info: input.info,
      urgency: input.urgency,
      creatorId: requesterId,
      visibility: input.visibility,
      publishedAt: input.visibility === 'public' ? now : null,
    })
    .returning()

  try {
    await storeAttachments(`tickets/${ticket!.reference}`, files, { ticketId: ticket!.id }, user.id)
  } catch (error) {
    await db.delete(schema.tickets).where(eq(schema.tickets.id, ticket!.id))
    throw error
  }
  await watchTicket(ticket!.id, user.id)

  if (requesterId !== user.id) {
    await watchTicket(ticket!.id, requesterId)
    await audit(event, 'ticket.opened_for_requester', { type: 'ticket', id: ticket!.id, name: ticket!.reference })
    await notify(event, requesterId, { type: 'ticket', message: `Support opened a ticket for you: ${quotedTitle(ticket!)}`, link: ticketLink(ticket!) })
  }

  if (ticket!.visibility === 'public') await broadcastPublicIssue(event, ticket!, 'published', user.id)
  await broadcastTicket(event, ticket!, 'ticket.created')
  // Only staff can select another requester. The filer chose the urgency, not the reporter.
  await notifyNewTicket(event, ticket!, user, { urgencyBy: requesterId !== user.id ? 'team' : 'creator' })
  return ticketDTO(ticket!, user)
})
