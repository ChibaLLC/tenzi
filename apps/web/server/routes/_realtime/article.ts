import { z } from 'zod'
import { ARTICLE_CLOSED, ARTICLE_LIVE } from '#shared/utils/article/live'

/**
 * Writing an article together (rfcs/0011-article-coediting.md): `/_realtime/article?id=…&v=…`. Not part of `ws.ts`,
 * where browsers only listen and anyone may connect: this one is for people who can write articles.
 */
const query = z.object({ id: z.coerce.number().int().positive(), v: z.coerce.number() })
const queryOf = (url: string | undefined) =>
  query.safeParse(Object.fromEntries(new URL(url ?? '/', 'http://localhost').searchParams)).data

export default defineWebSocketHandler({
  async upgrade(request) {
    if (!queryOf(request.url)) throw new Response('Bad request', { status: 400 })
    // A ticket is used up when the socket opens, where the person is looked up again.
    const ticket = realtimeTicketOf(request.url)
    if (ticket) {
      if (!(await liveTicketPerson(ticket, { consume: false }))) throw new Response('Unauthorized', { status: 401 })
    } else if (!(await livePerson(request))) throw new Response('Forbidden', { status: 403 })
  },
  async open(peer) {
    const url = peer.request?.url
    const ticket = realtimeTicketOf(url)
    const person = ticket ? await liveTicketPerson(ticket, { consume: true }) : await livePerson(peer)
    const asked = queryOf(url)
    if (!person || !asked) return peer.close(ARTICLE_CLOSED.notAllowed, 'Not allowed')
    if (asked.v !== ARTICLE_LIVE.version) return peer.close(ARTICLE_CLOSED.outdated, 'Reload the page')
    await joinArticle(peer, asked.id, person)
  },
  async message(peer, message) {
    const bytes = message.uint8Array()
    // "ping"
    if (bytes.length === 4 && message.text() === 'ping') return void peer.send('pong')
    await hearArticle(peer, bytes)
  },
  close: leaveArticle,
  error: leaveArticle,
})
