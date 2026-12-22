import type { H3Event } from 'h3'
import type { Peer } from 'crossws'
import { ARTICLE_CLOSED, ARTICLE_LIVE, decodeArticleMessage, encodeArticleMessage } from '#shared/utils/article/live'
import { decodeAwarenessUpdate } from './people'
import { ArticleRoom, type LivePeer } from './room'
import type { DurableLike } from '../realtime'
import { articleStore, type LivePerson, writersOf } from './store'

const log = useLogger('article-live')

/** One open socket: who it is, and which article it writes. */
interface LiveSocket extends LivePeer {
  article: number
  person: LivePerson
  /** Its number in the shared document, which the others see a cursor of. */
  client: number | null
  /** Sent away. Its browser may take its time to close the socket, or not do so at all. */
  ended: boolean
}

const rooms = new Map<number, ArticleRoom>()
/** Node only. On Cloudflare the sockets outlive this memory, so what we know of them is on the socket. */
const sockets = new Map<string, LiveSocket>()
const budgets = new Map<string, { left: number; at: number }>()

interface DurableSocket {
  readyState: number
  send(data: Uint8Array): void
  close(code: number, reason: string): void
  deserializeAttachment(): { i?: string; t?: Set<string> } | null
}
const PERSON = 'article-person:'
const CLIENT = 'article-client:'

function socket(
  id: string,
  known: { article: number; person: LivePerson; client: number | null },
  raw: { send(data: Uint8Array): unknown; close(code: number, reason: string): unknown },
): LiveSocket {
  const it: LiveSocket = {
    ...known,
    ended: false,
    id,
    userId: known.person.id,
    send(message) {
      try {
        raw.send(encodeArticleMessage(message))
      } catch {}
    },
    end(code) {
      it.ended = true
      try {
        raw.close(code, 'ended')
      } catch {}
    },
  }
  return it
}

function restore(ws: DurableSocket): LiveSocket | null {
  const state = ws.deserializeAttachment()
  const topics = [...(state?.t ?? [])]
  const person = topics.find((topic) => topic.startsWith(PERSON))
  if (!state?.i || !person) return null
  const client = topics.find((topic) => topic.startsWith(CLIENT))
  const known = JSON.parse(person.slice(PERSON.length)) as { article: number; person: LivePerson }
  const found = socket(state.i, { ...known, client: client ? Number(client.slice(CLIENT.length)) : null }, ws)
  // Closing, from either side.
  found.ended = ws.readyState !== 1
  return found
}
function socketsOf(article: number, durable: DurableLike | undefined) {
  const all = durable
    ? (durable.ctx.getWebSockets() as unknown as DurableSocket[]).flatMap((ws) => restore(ws) ?? [])
    : [...sockets.values()]
  return all.filter((one) => one.article === article && !one.ended)
}
function socketOf(peer: Peer) {
  if (!durableOf(peer)) return sockets.get(peer.id) ?? null
  return restore((peer as unknown as { _internal: { ws: DurableSocket } })._internal.ws)
}

function roomOf(article: number, durable: DurableLike | undefined) {
  const known = rooms.get(article)
  if (known) return known
  const room = new ArticleRoom(
    {
      ...articleStore(article, durable),
      async allowed(peers) {
        const people = (peers as LiveSocket[]).map((peer) => ({ ...peer.person, peer: peer.id }))
        return new Set([...(await writersOf(people))].map((one) => one.peer))
      },
    },
    () => socketsOf(article, durable),
    {
      empty: () => rooms.delete(article),
      error: (error) => log.error('article room failed', { article, error: String(error) }),
    },
  )
  rooms.set(article, room)
  return room
}

/** Lets somebody who may write (checked before) into the article. */
export async function joinArticle(peer: Peer, article: number, person: LivePerson) {
  const durable = durableOf(peer)
  if (durable) peer.subscribe(PERSON + JSON.stringify({ article, person }))
  else {
    sockets.set(
      peer.id,
      socket(peer.id, { article, person, client: null }, peer as unknown as Parameters<typeof socket>[2]),
    )
  }
  const joined = socketOf(peer)
  if (joined) await roomOf(article, durable).join(joined)
}

/** 200 messages at once and 60 a second: a browser sends about 35 a second at most. */
function withinRate(id: string) {
  const now = Date.now()
  const budget = budgets.get(id) ?? { left: 200, at: now }
  budget.left = Math.min(200, budget.left + ((now - budget.at) / 1000) * 60) - 1
  budget.at = now
  budgets.set(id, budget)
  return budget.left >= 0
}

export async function hearArticle(peer: Peer, bytes: Uint8Array) {
  const from = socketOf(peer)
  if (!from || from.ended) return
  const message = bytes.length <= ARTICLE_LIVE.maxMessage ? decodeArticleMessage(bytes) : null
  if (!message || !['have', 'change', 'people'].includes(message.type) || !withinRate(peer.id)) {
    return from.end(ARTICLE_CLOSED.refused)
  }
  const durable = durableOf(peer)
  const room = roomOf(from.article, durable)
  if (message.type !== 'people') return room.receive(from, message)

  const place = decodeAwarenessUpdate(message.update, from.person)
  if (!place) return from.end(ARTICLE_CLOSED.refused)
  if (from.client === null) {
    // Nobody speaks for somebody else's cursor. The same person may come back before their old connection ends.
    const taken = socketsOf(from.article, durable).some(
      (one) => one.client === place.client && one.userId !== from.userId,
    )
    if (taken) return from.end(ARTICLE_CLOSED.refused)
    if (durable) peer.subscribe(CLIENT + place.client)
    else sockets.get(peer.id)!.client = place.client
  } else if (from.client !== place.client) return from.end(ARTICLE_CLOSED.refused)
  return room.receive(from, { type: 'people', update: place.update })
}

export async function leaveArticle(peer: Peer) {
  const left = socketOf(peer)
  budgets.delete(peer.id)
  sockets.delete(peer.id)
  if (!left) return
  const durable = durableOf(peer)
  const others = socketsOf(left.article, durable).filter((one) => one.id !== left.id)
  if (left.client !== null && !others.some((one) => one.client === left.client)) {
    for (const other of others) other.send({ type: 'left', client: left.client })
  }
  await roomOf(left.article, durable).leave(left)
}

/** Here, where the article is open: something else changed or deleted it. */
export async function articleChangedHere(id: number, durable?: DurableLike) {
  await roomOf(id, durable).changedElsewhere()
}
/** Tells those who are writing the article. The API calls this after its own change. */
export function articleChangedElsewhere(event: H3Event, ...ids: number[]) {
  const cf = event.context.cloudflare as
    { durable?: DurableLike; durableFetch?: (req: Request) => Promise<Response> } | undefined
  const work =
    cf?.durableFetch && !cf.durable
      ? cf.durableFetch(
          new Request(`https://realtime.internal${sitePath('/_realtime/article-changed')}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ids }),
          }),
        )
      : Promise.all(ids.map((id) => articleChangedHere(id, cf?.durable)))
  event.waitUntil(work.then(() => {}).catch((error) => log.error('open article not updated', String(error))))
}

/** When a Node server stops. */
export const saveOpenArticles = () => Promise.all([...rooms.values()].map((room) => room.flush()))
