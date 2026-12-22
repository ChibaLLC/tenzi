import { ulid } from 'ulid'
import * as Y from 'yjs'
import { ARTICLE_CLOSED, ARTICLE_LIVE, type ArticleKind, type ArticleMessage } from '../../../shared/utils/article/live'
import { ARTICLE_BODY_MAX, ARTICLE_TITLE_MAX } from '../../../shared/utils/articles'
import {
  articleKind,
  type ArticleText,
  newArticleDoc,
  openArticleDoc,
  outsideChange,
  readArticleDoc,
  repairTables,
} from './document'

/** One browser that has the article open to write. */
export interface LivePeer {
  id: string
  userId: string
  send(message: ArticleMessage): void
  end(code: number): void
}
export interface LiveState {
  epoch: string
  kind: ArticleKind
  state: Uint8Array
  /** The revision of the article that `state` says the same as. */
  revision: number
}
export interface LiveArticle extends ArticleText {
  revision: number
  live: (LiveState & { updatedAt: Date }) | null
}
/** Where a room keeps things. Every write names the epoch and revision it follows, and does nothing after another. */
export interface LiveStore {
  load(): Promise<LiveArticle | null>
  /** The first shared document of an article, or a new one in place of `replaces`. */
  start(live: LiveState, replaces: string | null): Promise<void>
  /** Stores the text as the next revision, and the document with it. Answers whether nobody else changed it first. */
  save(from: LiveState, text: ArticleText, next: LiveState, byId: string | null): Promise<boolean>
  /** Stores only the document. */
  keep(from: LiveState, next: LiveState): Promise<void>
  /** Stores a text nobody is there to decide about in an article of its own. */
  copy(text: ArticleText, byId: string | null): Promise<void>
  /** Tells the team, after `save`. */
  saved(revision: number, byId: string | null, before: ArticleText): void
  /** Who of these may still write. */
  allowed(peers: LivePeer[]): Promise<Set<string>>
}

const SAVE_AFTER_MS = 800
const SAVE_WITHIN_MS = 3000
const RETRY_MS = 3000
const CHECK_MS = 5000
/** A document nobody opened for this long starts over from its text, without its history. */
const RENEW_AFTER_MS = 7 * 24 * 3600_000
const RENEW_SIZE = 500_000

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])
const sameText = (a: ArticleText, b: ArticleText) => a.title === b.title && a.body === b.body

/**
 * One article that is being written, on the only server that has it open (rfcs/0011-article-coediting.md). It passes
 * changes on, and stores the text about a second later. Everything happens one after the other, in `run`.
 */
export class ArticleRoom {
  private doc: Y.Doc | null = null
  /** What is stored, and the text it holds. */
  private stored!: LiveState
  private text!: ArticleText
  private counts = new Map<string, number>()
  private lastBy: string | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private waitingSince = 0
  private checkedAt = 0
  private tablesChanged = false
  private tail: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly store: LiveStore,
    /** Everyone connected now. The sockets can outlive this object on Cloudflare. */
    private readonly peers: () => LivePeer[],
    private readonly on: { empty(): void; error(error: unknown): void },
  ) {}

  private run<T>(work: () => Promise<T>) {
    const mine = this.tail.then(work).catch((error) => {
      this.on.error(error)
      return undefined
    })
    this.tail = mine
    mine.then(() => {
      if (this.tail === mine && !this.doc) this.on.empty()
    })
    return mine
  }
  private all(message: ArticleMessage, except?: string) {
    for (const peer of this.peers()) if (peer.id !== except) peer.send(message)
  }
  private hello(): ArticleMessage {
    const { epoch, kind, revision } = this.stored
    return { type: 'hello', epoch, kind, revision, vector: Y.encodeStateVector(this.doc!) }
  }

  join(peer: LivePeer) {
    return this.run(async () => {
      if (!(await this.open(peer))) return peer.end(ARTICLE_CLOSED.gone)
      peer.send(this.hello())
      this.all({ type: 'who' }, peer.id)
    })
  }

  receive(peer: LivePeer, message: ArticleMessage) {
    return this.run(async () => {
      if (!(await this.maySay(peer))) return
      if (message.type === 'people') return this.all(message, peer.id)
      if (!(await this.open())) return
      if (message.type === 'have') {
        try {
          peer.send({ type: 'rest', update: Y.encodeStateAsUpdate(this.doc!, message.vector) })
        } catch {
          peer.end(ARTICLE_CLOSED.refused)
        }
      }
      // Changes to an earlier document mean nothing in this one. `hello` tells the browser, if it doesn't know yet.
      if (message.type === 'change' && message.epoch === this.stored.epoch) {
        try {
          Y.applyUpdate(this.doc!, message.update, peer.id)
        } catch {
          return peer.end(ARTICLE_CLOSED.refused)
        }
        if (this.tablesChanged) this.repair()
        this.counts.set(peer.id, message.count)
        this.lastBy = peer.userId
        this.saveSoon()
      }
    })
  }

  leave(peer: { id: string }) {
    return this.run(async () => {
      this.counts.delete(peer.id)
      if (!this.peers().some((other) => other.id !== peer.id)) await this.close()
    })
  }

  /** Something outside changed or deleted the article. */
  changedElsewhere() {
    return this.run(async () => {
      if (!this.doc && !this.peers().length) return
      if (await this.open()) await this.catchUp()
    })
  }

  /** Stores what isn't stored yet, when the server stops. */
  flush() {
    return this.run(async () => this.doc && (await this.save()))
  }

  // --- The document --------------------------------------------------------------------------------------------------

  /** Loads the article when it isn't here. `joining` is the one who comes in, when somebody does. */
  private async open(joining?: LivePeer): Promise<boolean> {
    if (this.doc) return true
    const others = this.peers().filter((peer) => peer.id !== joining?.id)
    let article = await this.store.load()
    if (!article) {
      for (const peer of others) peer.end(ARTICLE_CLOSED.gone)
      return false
    }
    const { live } = article
    const old = live && !others.length && this.outgrown(article, live)
    if (!live || old) {
      const kind = articleKind(article.body)
      await this.store.start(this.fresh(article, kind, article.revision), live?.epoch ?? null)
      article = await this.store.load()
      if (!article?.live) return false
    }
    this.use(article.live!)
    if (article.revision !== this.stored.revision) await this.catchUp(article)
    // They were here before this server was, and may know more than it does.
    for (const peer of others) peer.send(this.hello())
    return !!this.doc
  }
  private outgrown(article: LiveArticle, live: LiveState & { updatedAt: Date }) {
    return (
      Date.now() - live.updatedAt.getTime() > RENEW_AFTER_MS ||
      live.state.length > RENEW_SIZE ||
      (live.kind === 'plain' && articleKind(article.body) === 'rich')
    )
  }
  private fresh(text: ArticleText, kind: ArticleKind, revision: number): LiveState {
    return { epoch: ulid(), kind, revision, state: Y.encodeStateAsUpdate(newArticleDoc(kind, text)) }
  }
  private use({ epoch, kind, state, revision }: LiveState) {
    this.doc?.destroy()
    this.stored = { epoch, kind, state, revision }
    this.doc = openArticleDoc(state)
    this.text = readArticleDoc(this.doc, kind)
    this.counts.clear()
    this.tablesChanged = false
    this.doc.getXmlFragment('text').observeDeep((events) => {
      this.tablesChanged ||= events.some(
        ({ target, changes }) =>
          target instanceof Y.XmlElement &&
          ['table', 'tableRow'].includes(target.nodeName) &&
          changes.added.size + changes.deleted.size > 0,
      )
    })
    this.doc.on('update', (update: Uint8Array, from: unknown) => {
      this.all({ type: 'change', epoch, count: 0, update }, typeof from === 'string' ? from : undefined)
    })
  }

  private repair() {
    repairTables(this.doc!, 'tables')
    this.tablesChanged = false
  }

  /** Takes in what was stored by something else: an app, an older tab, the previous version of Tenzi. */
  private async catchUp(known?: LiveArticle) {
    const article = known ?? (await this.store.load())
    if (!article) {
      for (const peer of this.peers()) peer.end(ARTICLE_CLOSED.gone)
      return this.forget()
    }
    const { live } = article
    if (live?.epoch === this.stored.epoch) {
      if (article.revision === this.stored.revision) return
      const change = outsideChange(this.stored.state, this.stored.kind, article)
      if (change) {
        const next = { ...this.stored, state: change.state, revision: article.revision }
        await this.store.keep(this.stored, next)
        this.stored = next
        this.text = readArticleDoc(openArticleDoc(change.state), next.kind)
        Y.applyUpdate(this.doc!, change.update)
        if (this.tablesChanged) this.repair()
        return this.saveSoon()
      }
    }
    // The document can't hold the new text, so there is a new one. Browsers with unsaved changes ask what to do.
    const mine = readArticleDoc(this.doc!, this.stored.kind)
    if (!this.peers().length && !sameText(mine, this.text)) await this.store.copy(mine, this.lastBy)
    const next =
      live && live.epoch !== this.stored.epoch && live.revision === article.revision
        ? live
        : this.fresh(article, articleKind(article.body), article.revision)
    if (next !== live) await this.store.start(next, live?.epoch ?? null)
    this.use(next)
    this.all(this.hello())
  }

  private forget() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.waitingSince = 0
    this.doc?.destroy()
    this.doc = null
    this.counts.clear()
  }
  private async close() {
    if (!this.doc) return
    // Nobody is left to send it again: try a few times before giving up.
    for (let tries = 0; tries < 3; tries++) {
      if (await this.save()) break
      await new Promise((resolve) => setTimeout(resolve, 500 * (tries + 1)))
    }
    if (!this.peers().length) this.forget()
  }

  // --- Saving --------------------------------------------------------------------------------------------------------

  private saveSoon(after = SAVE_AFTER_MS) {
    this.waitingSince ||= Date.now()
    clearTimeout(this.timer)
    const wait = Math.max(0, Math.min(after, this.waitingSince + SAVE_WITHIN_MS - Date.now()))
    this.timer = setTimeout(() => void this.run(() => this.save()), after === RETRY_MS ? RETRY_MS : wait)
  }

  /** Answers whether everything is stored, or never will be. */
  private async save(tries = 0): Promise<boolean> {
    clearTimeout(this.timer)
    this.waitingSince = 0
    if (!this.doc) return true
    const text = readArticleDoc(this.doc, this.stored.kind)
    if (text.title.length > ARTICLE_TITLE_MAX || text.body.length > ARTICLE_BODY_MAX) {
      this.all({ type: 'problem', code: 'too_long' })
      return true
    }
    const next = { ...this.stored, state: Y.encodeStateAsUpdate(this.doc) }
    try {
      if (sameText(text, this.text)) {
        if (!same(next.state, this.stored.state)) await this.store.keep(this.stored, next)
      } else {
        next.revision++
        const tooBig = next.state.length > (ARTICLE_LIVE.maxState * 3) / 4
        const written = tooBig ? this.fresh(text, this.stored.kind, next.revision) : next
        if (!(await this.store.save(this.stored, text, written, this.lastBy))) {
          await this.catchUp()
          return !this.doc || (tries < 5 && this.save(tries + 1))
        }
        this.store.saved(next.revision, this.lastBy, this.text)
        this.text = text
        if (tooBig) {
          this.tell(next.revision)
          this.use(written)
          this.all(this.hello())
          return true
        }
      }
    } catch (error) {
      this.on.error(error)
      this.all({ type: 'problem', code: 'not_saved' })
      this.saveSoon(RETRY_MS)
      return false
    }
    this.stored = next
    this.tell(next.revision)
    return true
  }
  private tell(revision: number) {
    for (const peer of this.peers()) peer.send({ type: 'saved', count: this.counts.get(peer.id) ?? 0, revision })
  }

  private async maySay(peer: LivePeer) {
    const here = await this.stillAllowed()
    if (here.some((other) => other.id === peer.id)) return true
    // Closed the page, or was sent away, before this was read. Last words count when they may still write.
    return !this.peers().some((other) => other.id === peer.id) && (await this.store.allowed([peer])).has(peer.id)
  }

  /** Everyone who may still write; the others are sent away, before they hear or say anything more. */
  private async stillAllowed() {
    const peers = this.peers()
    if (Date.now() - this.checkedAt < CHECK_MS) return peers
    const allowed = await this.store.allowed(peers)
    this.checkedAt = Date.now()
    return peers.filter((peer) => {
      if (allowed.has(peer.id)) return true
      peer.end(ARTICLE_CLOSED.notAllowed)
      return false
    })
  }
}
