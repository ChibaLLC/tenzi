import { and, asc } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from 'hub:db'
import { eligibleRequester } from '../../utils/ticket/requester'

const query = z.object({ q: z.string().trim().min(2).max(200) })

export default defineEventHandler(async (event) => {
  await requireStaff(event)
  if (event.context.apiScopes) throw createError({ status: 403, message: 'Select a requester in the signed-in app' })
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  const { q } = await getValidatedQuery(event, query.parse)
  const u = schema.users
  const rows = await db
    .select({ id: u.id, name: u.name, displayName: u.displayName, email: u.email, isGuest: u.isGuest })
    .from(u)
    .where(and(eligibleRequester(), personMatches(u, q)))
    .orderBy(asc(u.name), asc(u.id))
    .limit(20)
  return rows.map((row) => ({ id: row.id, name: displayName(row), email: row.email, isGuest: row.isGuest }))
})
