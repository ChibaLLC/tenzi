import { and, eq, isNull } from 'drizzle-orm'
import { schema } from 'hub:db'

/** An existing customer or guest, never a staff account, bot, or an address supplied as an identity. */
export function eligibleRequester() {
  const u = schema.users
  return and(eq(u.role, 'external'), isNull(u.suspendedAt), isNull(u.botAppId))
}
