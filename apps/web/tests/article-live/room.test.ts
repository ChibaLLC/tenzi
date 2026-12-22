import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { newArticleDoc, readArticleDoc } from '../../server/utils/article-live/document'
import { decodeAwarenessUpdate } from '../../server/utils/article-live/people'
import { ArticleRoom, type LiveArticle, type LivePeer, type LiveStore } from '../../server/utils/article-live/room'
import {
  ARTICLE_CLOSED,
  type ArticleMessage,
  decodeArticleMessage,
  encodeArticleMessage,
} from '../../shared/utils/article/live'

/** A database with one article, which outlives the rooms. */
function database(body = 'One\n\nTwo\n\nThree') {
  const db = {
    article: { title: 'T', body, revision: 1, live: null } as LiveArticle | null,
    copies: [] as string[],
    saves: 0,
    fails: 0,
    denied: new Set<string>(),
  }
  const store: LiveStore = {
    load: async () => structuredClone(db.article),
    async start(live, replaces) {
      if ((db.article!.live?.epoch ?? null) === replaces) db.article!.live = { ...live, updatedAt: new Date() }
    },
    async save(from, text, next) {
      if (db.fails-- > 0) throw new Error('database is away')
      if (db.article?.revision !== from.revision) return false
      db.saves++
      db.article = { ...text, revision: next.revision, live: { ...next, updatedAt: new Date() } }
      return true
    },
    async keep(from, next) {
      if (db.article?.live?.epoch === from.epoch && db.article.live.revision === from.revision)
        db.article.live = { ...next, updatedAt: new Date() }
    },
    copy: async (text) => void db.copies.push(text.body),
    saved: () => {},
    allowed: async (peers) => new Set(peers.filter((p) => !db.denied.has(p.userId)).map((p) => p.id)),
  }
  return { db, store }
}

/** The server: rooms come and go, sockets stay unless told otherwise. */
function server(store: LiveStore) {
  const peers = new Map<string, LivePeer>()
  const errors: unknown[] = []
  let room = make()
  function make() {
    return new ArticleRoom(store, () => [...peers.values()], { empty() {}, error: (e) => void errors.push(e) })
  }
  return {
    peers,
    errors,
    get room() {
      return room
    },
    /** Its memory is lost, as when Cloudflare puts the Durable Object to sleep or a process dies. */
    forget() {
      room = make()
    },
  }
}

/** A browser, as app/utils/articleLive.ts. */
function browser(host: ReturnType<typeof server>, id: string) {
  const it = {
    id,
    doc: new Y.Doc(),
    epoch: '',
    kind: 'rich' as 'rich' | 'plain',
    count: 0,
    saved: 0,
    ended: 0,
    conflict: false,
    problem: '',
    online: false,
    work: [] as Promise<unknown>[],
    async connect() {
      it.online = true
      host.peers.set(id, peer)
      await host.room.join(peer)
      await it.settled()
    },
    async disconnect() {
      it.online = false
      host.peers.delete(id)
      await host.room.leave(peer)
    },
    async settled() {
      while (it.work.length) await Promise.all(it.work.splice(0))
    },
    paragraph(at: number) {
      return (it.doc.getXmlFragment('text').get(at) as Y.XmlElement).get(0) as Y.XmlText
    },
    write(at: number, text: string) {
      const node = it.paragraph(at)
      node.insert(node.length, text)
    },
    text: () => readArticleDoc(it.doc, it.kind).body,
  }
  const tell = (message: ArticleMessage) => {
    if (it.online) it.work.push(host.room.receive(peer, decodeArticleMessage(encodeArticleMessage(message))!))
  }
  const listen = () =>
    it.doc.on('update', (update: Uint8Array, from: unknown) => {
      if (from === 'server') return
      it.count++
      tell({ type: 'change', epoch: it.epoch, count: it.count, update })
    })
  listen()
  const peer: LivePeer = {
    id,
    userId: `user-${id}`,
    send(raw) {
      if (!it.online) return
      const message = decodeArticleMessage(encodeArticleMessage(raw))!
      if (message.type === 'hello') {
        if (it.epoch && it.epoch !== message.epoch) {
          if (it.count > it.saved) return void (it.conflict = true)
          it.doc = new Y.Doc()
          it.count = it.saved = 0
          listen()
        }
        it.epoch = message.epoch
        it.kind = message.kind
        tell({ type: 'have', vector: Y.encodeStateVector(it.doc) })
        if (it.count > it.saved) {
          const update = Y.encodeStateAsUpdate(it.doc, message.vector)
          tell({ type: 'change', epoch: it.epoch, count: it.count, update })
        }
      }
      if (message.type === 'rest' || message.type === 'change') Y.applyUpdate(it.doc, message.update, 'server')
      if (message.type === 'saved') it.saved = Math.max(it.saved, message.count)
      if (message.type === 'problem') it.problem = message.code
    },
    end(code) {
      it.ended = code
      it.online = false
      host.peers.delete(id)
    },
  }
  return it
}
const everyone = async (...all: ReturnType<typeof browser>[]) => {
  for (let i = 0; i < 4; i++) for (const one of all) await one.settled()
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
const later = (ms = 1000) => vi.advanceTimersByTimeAsync(ms)

describe('writing an article together', () => {
  it('opens an article once for two people who come together', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await Promise.all([a.connect(), b.connect()])
    await everyone(a, b)
    expect([a.text(), b.text()]).toEqual(['One\n\nTwo\n\nThree', 'One\n\nTwo\n\nThree'])
    // Opening isn't an edit.
    await later()
    expect(db.article!.revision).toBe(1)
  })

  it('merges what they write at once, and stores it as Markdown', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    a.write(0, ' A')
    b.write(2, ' B')
    a.doc.getText('title').insert(1, 'itle')
    await everyone(a, b)
    await later()
    expect(a.text()).toBe('One A\n\nTwo\n\nThree B')
    expect(b.text()).toBe(a.text())
    expect(db.article).toMatchObject({ title: 'Title', body: a.text(), revision: 2 })
    expect([a.saved, b.saved]).toEqual([a.count, b.count])
  })

  it('keeps the last words of somebody who closes the page at once', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    a.write(0, ' last')
    // The connection is gone before the server gets to what it just received.
    await a.disconnect()
    await everyone(a, b)
    expect(b.text()).toBe('One last\n\nTwo\n\nThree')
    b.write(1, ' too')
    await b.disconnect()
    await everyone(b)
    expect(db.article!.body).toBe('One last\n\nTwo too\n\nThree')
  })

  it('takes nothing more from somebody who may not write any more, though they left', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    db.denied.add('user-a')
    a.write(0, ' last')
    await a.disconnect()
    await everyone(a, b)
    await later()
    expect(db.article!.body).toBe('One\n\nTwo\n\nThree')
  })

  it('keeps edits made offline, by a server that forgot everything meanwhile', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    await a.disconnect()
    a.write(0, ' offline')
    b.write(2, ' B')
    await everyone(a, b)
    await later()
    await b.disconnect()
    host.forget()
    await a.connect()
    await everyone(a)
    await later()
    expect(a.text()).toBe('One offline\n\nTwo\n\nThree B')
    expect(db.article!.body).toBe(a.text())
    expect(a.saved).toBe(a.count)
  })

  it('loses nothing when the memory of the server goes before it saved', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    a.write(0, ' lost?')
    await everyone(a, b)
    const old = host.room
    vi.clearAllTimers()
    host.forget()
    expect(host.room).not.toBe(old)
    b.write(2, ' B')
    await everyone(a, b)
    await later()
    expect(db.article!.body).toBe('One lost?\n\nTwo\n\nThree B')
    expect(a.saved).toBe(a.count)
    expect(host.errors).toEqual([])
  })

  it('saves when the last person leaves, and tries again when the database is away', async () => {
    const { db, store } = database()
    const host = server(store)
    const a = browser(host, 'a')
    await a.connect()
    a.write(1, ' x')
    await a.settled()
    db.fails = 1
    await later(900)
    expect(a.problem).toBe('not_saved')
    expect(a.saved).toBeLessThan(a.count)
    await later(3000)
    expect(db.article!.body).toBe('One\n\nTwo x\n\nThree')
    a.write(1, 'y')
    await a.settled()
    await a.disconnect()
    expect(db.article!.body).toBe('One\n\nTwo xy\n\nThree')
  })

  it('takes in a change from an older tab or the API, and keeps both', async () => {
    const { db, store } = database()
    const host = server(store)
    const a = browser(host, 'a')
    await a.connect()
    a.write(2, ' live')
    await a.settled()
    Object.assign(db.article!, { body: 'One API\n\nTwo\n\nThree', revision: 2 })
    await host.room.changedElsewhere()
    await later()
    expect(a.text()).toBe('One API\n\nTwo\n\nThree live')
    expect(db.article).toMatchObject({ body: a.text(), revision: 3 })
    // Not told about this one: saving finds out.
    Object.assign(db.article!, { body: db.article!.body.replace('Two', 'Two old tab'), revision: 4 })
    a.write(0, '!')
    await a.settled()
    await later()
    expect(db.article).toMatchObject({ body: 'One API!\n\nTwo old tab\n\nThree live', revision: 5 })
  })

  it('starts over with a text the editor can’t hold, and leaves unsaved changes to their writer', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    a.write(2, ' mine')
    await a.settled()
    Object.assign(db.article!, { body: '<b>HTML</b>', revision: 2 })
    await host.room.changedElsewhere()
    await everyone(a, b)
    expect(a.conflict).toBe(true)
    expect(a.text()).toContain('Three mine')
    expect(b).toMatchObject({ conflict: false, kind: 'plain' })
    expect(b.text()).toBe('<b>HTML</b>')
    await b.disconnect()
    await a.disconnect()
    expect(db.article!.body).toBe('<b>HTML</b>')
  })

  it('puts a table right that two people changed while apart, once', async () => {
    const { db, store } = database('| A | B |\n| :- | -: |\n| 1 | 2 |')
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    const table = (one: typeof a) => one.doc.getXmlFragment('text').get(0) as Y.XmlElement
    const rows = (one: typeof a) => table(one).toArray() as Y.XmlElement[]
    const cell = (type: string, text: string) => {
      const [node, line] = [new Y.XmlElement(type), new Y.XmlElement('paragraph')]
      line.insert(0, [new Y.XmlText(text)])
      node.insert(0, [line])
      return node
    }
    await a.disconnect()
    // One adds a column in the middle, the other a row.
    rows(a).forEach((row, at) => row.insert(1, [cell(at ? 'tableCell' : 'tableHeader', at ? '' : 'New')]))
    const row = new Y.XmlElement('tableRow')
    row.insert(0, [cell('tableCell', '3'), cell('tableCell', '')])
    table(b).insert(2, [row])
    await everyone(b)
    await a.connect()
    await everyone(a, b)
    await later()
    const lines = db.article!.body.trim().split('\n')
    expect(lines.map((line) => line.replace(/ +/g, ' ').replace(/-+/g, '-'))).toEqual([
      '| A | New | B |',
      '| :- | - | -: |',
      '| 1 | | 2 |',
      '| 3 | | |',
    ])
    for (const one of [a, b]) expect(rows(one).map((each) => each.length)).toEqual([3, 3, 3])
  })

  it('co-edits plain Markdown too', async () => {
    const { db, store } = database('<b>x</b>\n\ny')
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    a.doc.getText('markdown').insert(0, 'A ')
    b.doc.getText('markdown').insert(11, ' B')
    await everyone(a, b)
    await later()
    expect(db.article!.body).toBe('A <b>x</b>\n\ny B')
  })

  it('sends away who may no longer write, before they say or hear more', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    a.write(0, ' ok')
    await everyone(a, b)
    await later(6000)
    db.denied.add('user-b')
    a.write(0, ' secret')
    await everyone(a, b)
    expect(b.ended).toBe(ARTICLE_CLOSED.notAllowed)
    expect(b.text()).not.toContain('secret')
    await later(6000)
    db.denied.add('user-a')
    a.write(0, ' refused')
    await everyone(a)
    await later()
    expect(a.ended).toBe(ARTICLE_CLOSED.notAllowed)
    expect(db.article!.body).toBe('One ok secret\n\nTwo\n\nThree')
  })

  it('ends when the article is deleted, and refuses nonsense', async () => {
    const { db, store } = database()
    const host = server(store)
    const [a, b] = [browser(host, 'a'), browser(host, 'b')]
    await a.connect()
    await b.connect()
    await host.room.receive(host.peers.get('b')!, {
      type: 'change',
      epoch: b.epoch,
      count: 1,
      update: new Uint8Array([9, 9, 9, 9, 255]),
    })
    expect(b.ended).toBe(ARTICLE_CLOSED.refused)
    db.article = null
    await host.room.changedElsewhere()
    expect(a.ended).toBe(ARTICLE_CLOSED.gone)
  })

  it('drops what the editor can’t show, and says when a text is too long', async () => {
    const { db, store } = database('One')
    const host = server(store)
    const a = browser(host, 'a')
    await a.connect()
    a.doc.getXmlFragment('text').insert(0, [new Y.XmlElement('script'), new Y.XmlElement('bulletList')])
    a.write(2, ' more')
    await a.settled()
    await later()
    expect(db.article!.body).toBe('One more')
    a.write(2, 'x'.repeat(210_000))
    await a.settled()
    await later()
    expect(a.problem).toBe('too_long')
    expect(db.article!.body).toBe('One more')
  })

  it('starts a long-unused article over, so its history doesn’t grow for ever', async () => {
    const { db, store } = database()
    const host = server(store)
    const a = browser(host, 'a')
    await a.connect()
    await a.disconnect()
    const before = db.article!.live!.epoch
    await later(8 * 24 * 3600_000)
    host.forget()
    const b = browser(host, 'b')
    await b.connect()
    expect(db.article!.live!.epoch).not.toBe(before)
    expect(b.text()).toBe('One\n\nTwo\n\nThree')
  })
})

describe('messages', () => {
  it('reads every message it writes, and nothing else', () => {
    const bytes = new Uint8Array([1, 2, 3])
    const messages: ArticleMessage[] = [
      { type: 'hello', epoch: 'e', kind: 'plain', revision: 3, vector: bytes },
      { type: 'have', vector: bytes },
      { type: 'rest', update: bytes },
      { type: 'change', epoch: 'e', count: 300, update: bytes },
      { type: 'saved', count: 2, revision: 5 },
      { type: 'people', update: bytes },
      { type: 'left', client: 4_294_967_295 },
      { type: 'who' },
      { type: 'problem', code: 'too_long' },
    ]
    for (const message of messages) expect(decodeArticleMessage(encodeArticleMessage(message))).toEqual(message)
    for (const junk of [[], [99], [3, 255], [0, 50, 1]]) expect(decodeArticleMessage(new Uint8Array(junk))).toBeNull()
  })

  it('names people itself, whatever they call themselves', async () => {
    const { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } = await import('y-protocols/awareness')
    const doc = new Y.Doc()
    const me = new Awareness(doc)
    me.setLocalState({ user: { name: 'The boss' }, cursor: null, extra: 1 })
    const place = decodeAwarenessUpdate(encodeAwarenessUpdate(me, [doc.clientID]), { id: 'u1', name: 'Jane' })!
    expect(place.client).toBe(doc.clientID)
    const other = new Awareness(new Y.Doc())
    applyAwarenessUpdate(other, place.update, null)
    expect(other.getStates().get(doc.clientID)).toEqual({ cursor: null, user: { id: 'u1', name: 'Jane' } })
    expect(decodeAwarenessUpdate(new Uint8Array([2, 1, 1]), { id: '', name: '' })).toBeNull()
    for (const one of [me, other]) one.destroy()
  })
  it('makes a document the server and the browser agree on', () => {
    expect(readArticleDoc(newArticleDoc('rich', { title: ' a ', body: 'b' }), 'rich')).toEqual({
      title: 'a',
      body: 'b',
    })
  })
})
