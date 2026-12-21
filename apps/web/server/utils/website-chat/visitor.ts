import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { db, schema } from 'hub:db'

/**
 * The visitor token: who someone is inside the chat bubble on another website, where cookies can't be relied on.
 * `<guestId>.<expiry>.<signature>`, kept by the iframe and sent in `x-tenzi-visitor`. It only ever stands for a guest:
 * once that account is registered, suspended or deleted, the token stops working.
 */
const TOKEN_TTL_MS = 180 * 24 * 60 * 60_000
const RENEW_BELOW_MS = 150 * 24 * 60 * 60_000
const signer = createSigner('tenzi:website-chat-visitor')

/** Whether the request comes from the chat's iframe (server/middleware/0.visitor.ts). */
export function isVisitorRequest(event: H3Event) {
  return event.context.websiteVisitor === true
}

/** Sends a (new) token for this guest with the answer. */
export async function sendVisitorToken(event: H3Event, guestId: string) {
  const payload = `${guestId}.${Date.now() + TOKEN_TTL_MS}`
  setResponseHeader(event, VISITOR_HEADER, `${payload}.${await signer.sign(payload)}`)
}

/** The guest a token stands for, or null. Tokens in use are renewed long before they end. */
export async function visitorOf(event: H3Event, token: string) {
  const match = token.match(/^([0-9A-Za-z]{1,40})\.(\d{13})\.([A-Za-z0-9_-]{43})$/)
  if (!match) return null
  const [, guestId, expiry, signature] = match
  const left = Number(expiry) - Date.now()
  if (left < 0 || !(await signer.verify(`${guestId}.${expiry}`, signature!))) return null
  const guest = await db.query.users.findFirst({ where: eq(schema.users.id, guestId!) })
  if (!guest?.isGuest || guest.suspendedAt) return null
  if (left < RENEW_BELOW_MS) await sendVisitorToken(event, guest.id)
  return guest
}
