import { eq } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import { type LivePerson, writersOf } from './store'

async function writer(id: string, signIn: { device?: string | null; grant?: string | null }) {
  const user = await db.query.users.findFirst({ where: eq(schema.users.id, id) })
  if (!user || (await mustSetUpTwoFactor(user))) return null
  const person: LivePerson = {
    id,
    name: user.name || 'Someone',
    device: signIn.device ?? null,
    grant: signIn.grant ?? null,
  }
  return (await writersOf([person])).size ? person : null
}

/** The person behind a socket's cookie, when they may write articles. */
export async function livePerson(request: Parameters<typeof getUserSession>[0]) {
  const session = await getUserSession(request)
  return session.user ? writer(session.user.id, { device: deviceIdOf(session) }) : null
}

/** The same for the desktop and mobile apps. Tickets made with an API token have no `grant`, and aren't enough. */
export async function liveTicketPerson(ticket: string, options: { consume: boolean }) {
  const grant = realtimeTicketGrant(ticket)
  const user = grant ? await realtimeTicketUser(ticket, options) : null
  return user ? writer(user.id, { grant }) : null
}
