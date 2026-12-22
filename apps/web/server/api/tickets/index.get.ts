import { count, desc, eq } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { ticketActivity, ticketListFilter, ticketListQuery } from '../../utils/ticket/list'

export const query = ticketListQuery

export default defineEventHandler(async (event) => {
  const user = await ticketViewer(event)
  const input = await getValidatedQuery(event, query.parse)
  const internal = isInternal(user)
  const t = schema.tickets
  const filter = await ticketListFilter(user, input)
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(t)
      .where(filter)
      // Latest activity first (the list's Updated column), so a ticket with a new reply rises to the top.
      .orderBy(desc(ticketActivity), desc(t.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ value: count() }).from(t).where(filter),
  ])

  const items = await withCreatorNames(rows, user)
  if (internal && rows.length) {
    // The team sees which tickets already went to a project, so a ticket isn't handed off twice.
    const linked = await db
      .select({ ticketId: schema.tasks.ticketId, number: schema.tasks.number, key: schema.projects.key })
      .from(schema.tasks)
      .innerJoin(schema.projects, eq(schema.tasks.projectId, schema.projects.id))
      .where(inList(schema.tasks.ticketId, rows.map((r) => r.id)))
    const sla = await slaTimers(rows.map((r) => r.id))
    for (const item of items) {
      item.sla = sla.get(item.id) ?? []
      item.tasks = linked.filter((l) => l.ticketId === item.id).map((l) => ({ ref: `${l.key}-${l.number}`, projectKey: l.key, number: l.number }))
    }
  }

  return { items, total: total?.value ?? 0, page: input.page, pageSize: input.pageSize }
})
