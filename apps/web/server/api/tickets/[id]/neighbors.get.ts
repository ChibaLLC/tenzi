import { and, asc, count, desc, eq, gt, lt, or } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { ticketActivity, ticketListFilter, ticketListQuery } from '../../../utils/ticket/list'

/** Neighbors in the same list, including across page boundaries. Never include tickets outside the viewer's scope. */
export default defineEventHandler(async (event) => {
  const user = await ticketViewer(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await getValidatedQuery(event, ticketListQuery.parse)
  const ticket = await loadTicketFor(user, id)
  const t = schema.tickets
  const filter = await ticketListFilter(user, input)
  const [match] = await db
    .select({ id: t.id })
    .from(t)
    .where(and(filter, eq(t.id, id)))
    .limit(1)
  if (!match) return { previous: null, next: null }

  const time = (ticket.updatedAt ?? ticket.createdAt).getTime()
  const newer = and(filter, or(gt(ticketActivity, time), and(eq(ticketActivity, time), gt(t.id, id))))
  const older = and(filter, or(lt(ticketActivity, time), and(eq(ticketActivity, time), lt(t.id, id))))
  const [[previous], [next], [position]] = await Promise.all([
    db.select({ id: t.id }).from(t).where(newer).orderBy(asc(ticketActivity), asc(t.id)).limit(1),
    db.select({ id: t.id }).from(t).where(older).orderBy(desc(ticketActivity), desc(t.id)).limit(1),
    db.select({ n: count() }).from(t).where(newer),
  ])
  const index = position?.n ?? 0
  return {
    previous: previous ? { ...previous, page: Math.floor((index - 1) / input.pageSize) + 1 } : null,
    next: next ? { ...next, page: Math.floor((index + 1) / input.pageSize) + 1 } : null,
  }
})
