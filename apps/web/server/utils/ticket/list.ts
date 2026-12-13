import { and, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from 'hub:db'
import type { TicketViewer } from '../tickets'

export const ticketListQuery = z.object({
  /** A status, or `active` for open and pending tickets. Absent: every status. */
  status: z.enum([...TICKET_STATUSES, 'active']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(200).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** Internal people: only tickets they opened. */
  mine: z.stringbool().optional(),
  /** Internal people: `me`, `none`, or a user id. */
  assignee: z.string().max(64).optional(),
  /** Internal people: tickets with this label. */
  label: z.coerce.number().int().positive().optional(),
  /** Internal people: public or private tickets only. */
  visibility: z.enum(TICKET_VISIBILITIES).optional(),
  /** People outside the team: their own tickets (default) or every public one. */
  scope: z.enum(['mine', 'public']).default('mine'),
})

export const ticketActivity = sql<number>`coalesce(${schema.tickets.updatedAt}, ${schema.tickets.createdAt})`

export async function ticketListFilter(user: TicketViewer, input: z.output<typeof ticketListQuery>) {
  const t = schema.tickets
  const where: (SQL | undefined)[] = []

  if (isInternal(user)) {
    if (input.mine) where.push(eq(t.creatorId, user.id))
    if (input.visibility) where.push(eq(t.visibility, input.visibility))
    if (input.label)
      where.push(
        inArray(
          t.id,
          db
            .select({ id: schema.ticketLabels.ticketId })
            .from(schema.ticketLabels)
            .where(eq(schema.ticketLabels.labelId, input.label)),
        ),
      )
    if (input.assignee) {
      where.push(
        input.assignee === 'none'
          ? isNull(t.assigneeId)
          : eq(t.assigneeId, input.assignee === 'me' ? user.id : input.assignee),
      )
    }
  } else {
    where.push(input.scope === 'public' ? eq(t.visibility, 'public') : eq(t.creatorId, user.id))
  }
  if (input.status === 'active') where.push(inArray(t.status, ['Open', 'Pending']))
  else if (input.status) where.push(eq(t.status, input.status))
  if (input.from) where.push(gte(t.createdAt, input.from))
  if (input.to) where.push(lte(t.createdAt, new Date(input.to.getTime() + 86_400_000 - 1)))
  if (input.q) {
    // Only the team may search by reporter name or email.
    const people = isInternal(user)
      ? await db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(personMatches(schema.users, input.q))
          .limit(200)
      : []
    where.push(
      or(
        likeText(t.reference, input.q),
        likeText(t.title, input.q),
        likeText(t.info, input.q),
        people.length
          ? inList(
              t.creatorId,
              people.map((p) => p.id),
            )
          : undefined,
      ),
    )
  }

  return and(...where)
}
