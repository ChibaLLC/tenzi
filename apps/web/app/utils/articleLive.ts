import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import {
  ARTICLE_CLOSED,
  ARTICLE_LIVE,
  type ArticleKind,
  type ArticleMessage,
  type ArticleProblem,
  decodeArticleMessage,
  encodeArticleMessage,
} from '#shared/utils/article/live'

export interface ArticlePerson {
  id: string
  name: string
}
export interface ArticleLiveState {
  /**
   * `connecting` until the text is here for the first time, `alone` when that didn't work out, `ended` when the server
   * doesn't let this person write any more.
   */
  status: 'connecting' | 'live' | 'offline' | 'alone' | 'ended' | 'gone'
  kind: ArticleKind
  /** Which document this is, for the editor to start over with another one. 0: the text isn't here yet. */
  document: number
  saved: boolean
  problem: ArticleProblem | null
  /** The newest stored revision. */
  revision: number
  /** The article started over while something here wasn't saved. The person chooses. */
  conflict: boolean
  /** Teammates who have it open. */
  people: ArticlePerson[]
}

const FIRST_WAIT_MS = 6000
const KEEPALIVE_MS = 20_000
const SEND_EVERY_MS = 60
/** Marks what came from the server. */
const REMOTE = Symbol('remote')

/** One article that is written with others: the shared document, and the connection to the server that keeps it. */
export class ArticleLive {
  doc = new Y.Doc()
  awareness = new Awareness(this.doc)
  readonly state = shallowReactive<ArticleLiveState>({
    status: 'connecting',
    kind: 'rich',
    document: 0,
    saved: true,
    problem: null,
    revision: 0,
    conflict: false,
    people: [],
  })

  private epoch = ''
  private documents = 0
  /** Changes made here, and how many of them are stored. */
  private count = 0
  private stored = 0
  private outbox: Uint8Array[] = []
  private sending?: ReturnType<typeof setTimeout>
  private telling?: ReturnType<typeof setTimeout>
  private socket: WebSocket | null = null
  /** The server and this browser have compared what they have. */
  private together = false
  private closed = false
  private attempt = 0
  private retry?: ReturnType<typeof setTimeout>
  private firstWait?: ReturnType<typeof setTimeout>
  private keepalive?: ReturnType<typeof setInterval>
  private heard = 0
  private waiting = new Set<(saved: boolean) => void>()

  constructor(
    private readonly id: number,
    private readonly userId: string | undefined,
    private readonly url: (path: string) => Promise<string>,
  ) {
    this.listen()
    this.firstWait = setTimeout(() => this.state.status === 'connecting' && this.stop('alone'), FIRST_WAIT_MS)
    window.addEventListener('online', this.online)
    window.addEventListener('offline', this.offline)
    window.addEventListener('pagehide', this.leaving)
    document.addEventListener('visibilitychange', this.leaving)
    this.connect()
  }

  // --- The document --------------------------------------------------------------------------------------------------

  private listen() {
    this.awareness.setLocalState({ cursor: null })
    this.doc.on('update', (update: Uint8Array, from: unknown) => {
      if (from === REMOTE) return
      this.count++
      this.state.saved = false
      this.outbox.push(update)
      this.sending ??= setTimeout(() => this.send(), SEND_EVERY_MS)
    })
    this.awareness.on('update', (_: unknown, from: unknown) => {
      if (from !== REMOTE) this.sayWhere()
      const people = new Map<string, ArticlePerson>()
      for (const [client, state] of this.awareness.getStates()) {
        const user = (state as { user?: ArticlePerson }).user
        if (client !== this.doc.clientID && user && user.id !== this.userId) people.set(user.id, user)
      }
      const names = (list: ArticlePerson[]) => list.map((person) => person.id).join()
      if (names([...people.values()]) !== names(this.state.people)) this.state.people = [...people.values()]
    })
  }
  private startOver() {
    clearTimeout(this.sending)
    clearTimeout(this.telling)
    this.sending = this.telling = undefined
    this.outbox = []
    this.count = this.stored = 0
    this.awareness.destroy()
    this.doc.destroy()
    this.doc = new Y.Doc()
    this.awareness = new Awareness(this.doc)
    this.listen()
    this.epoch = ''
    this.state.document = 0
    this.state.people = []
    this.state.saved = true
    this.state.conflict = false
    this.state.problem = null
  }
  /** Gives up what is only here, after a conflict. */
  useTheirs() {
    this.startOver()
    this.state.status = 'offline'
    this.reconnect(0)
  }

  /** Resolves when everything written until now is stored, or false after `within`. */
  whenSaved(within = 5000) {
    if (this.state.saved) return Promise.resolve(true)
    if (this.state.conflict || this.closed) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      const done = (saved: boolean) => {
        clearTimeout(timer)
        this.waiting.delete(done)
        resolve(saved)
      }
      const timer = setTimeout(done, within, false)
      this.waiting.add(done)
    })
  }

  // --- Messages ------------------------------------------------------------------------------------------------------

  private say(message: ArticleMessage) {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(encodeArticleMessage(message) as Uint8Array<ArrayBuffer>)
  }
  private send() {
    clearTimeout(this.sending)
    this.sending = undefined
    // What isn't sent now is compared and sent after connecting again.
    if (this.together && this.outbox.length) {
      this.say({ type: 'change', epoch: this.epoch, count: this.count, update: Y.mergeUpdates(this.outbox) })
    }
    this.outbox = []
  }
  private sayWhere() {
    this.telling ??= setTimeout(() => {
      this.telling = undefined
      if (this.together)
        this.say({ type: 'people', update: encodeAwarenessUpdate(this.awareness, [this.doc.clientID]) })
    }, SEND_EVERY_MS)
  }

  private hear(message: ArticleMessage) {
    switch (message.type) {
      case 'hello':
        if (this.epoch && this.epoch !== message.epoch) {
          if (!this.state.saved) {
            this.state.conflict = true
            this.drop()
            return
          }
          // With a new number for this browser, so on a new connection.
          this.drop()
          this.startOver()
          return this.reconnect(0)
        }
        this.epoch = message.epoch
        this.state.kind = message.kind
        this.state.revision = message.revision
        this.together = true
        this.say({ type: 'have', vector: Y.encodeStateVector(this.doc) })
        if (!this.state.saved) {
          this.outbox = [Y.encodeStateAsUpdate(this.doc, message.vector)]
          this.send()
        }
        return
      case 'rest':
        Y.applyUpdate(this.doc, message.update, REMOTE)
        this.attempt = 0
        clearTimeout(this.firstWait)
        // The text is only shown once it is complete: an editor would fill an empty one.
        if (!this.state.document) this.state.document = ++this.documents
        this.state.status = 'live'
        this.sayWhere()
        return
      case 'change':
        Y.applyUpdate(this.doc, message.update, REMOTE)
        return
      case 'saved':
        this.stored = Math.max(this.stored, message.count)
        this.state.revision = message.revision
        this.state.problem = null
        if (this.stored >= this.count) {
          this.state.saved = true
          for (const done of this.waiting) done(true)
        }
        return
      case 'problem':
        this.state.problem = message.code
        return
      case 'people':
        applyAwarenessUpdate(this.awareness, message.update, REMOTE)
        return
      case 'left':
        if (message.client !== this.doc.clientID) removeAwarenessStates(this.awareness, [message.client], REMOTE)
        return
      case 'who':
        this.sayWhere()
    }
  }
  // --- The connection ------------------------------------------------------------------------------------------------

  private async connect() {
    if (this.closed || this.socket || this.state.conflict) return
    let url: string
    try {
      url = await this.url(`/_realtime/article`)
    } catch {
      return this.reconnect()
    }
    if (this.closed || this.socket) return
    const address = new URL(url)
    address.searchParams.set('id', String(this.id))
    address.searchParams.set('v', String(ARTICLE_LIVE.version))
    const socket = new WebSocket(address)
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    this.heard = Date.now()
    this.keepalive = setInterval(() => {
      // Nothing came back since the last time: the connection is dead, whatever the browser believes.
      if (Date.now() - this.heard > KEEPALIVE_MS * 1.5) return this.lost(socket)
      if (socket.readyState === WebSocket.OPEN) socket.send('ping')
    }, KEEPALIVE_MS)
    socket.onmessage = (event) => {
      if (this.socket !== socket) return
      this.heard = Date.now()
      const message = event.data instanceof ArrayBuffer ? decodeArticleMessage(new Uint8Array(event.data)) : null
      if (message) this.hear(message)
    }
    socket.onclose = (event) => this.lost(socket, event.code)
  }
  private drop() {
    clearInterval(this.keepalive)
    this.together = false
    const socket = this.socket
    this.socket = null
    socket?.close()
    const others = [...this.awareness.getStates().keys()].filter((client) => client !== this.doc.clientID)
    removeAwarenessStates(this.awareness, others, REMOTE)
  }
  private lost(socket: WebSocket, code?: number) {
    if (this.socket !== socket) return
    this.drop()
    if (code === ARTICLE_CLOSED.gone) return this.stop('gone')
    const first = this.state.status === 'connecting'
    if (code === ARTICLE_CLOSED.notAllowed || code === ARTICLE_CLOSED.signedOut || code === ARTICLE_CLOSED.outdated)
      return this.stop(first ? 'alone' : 'ended')
    // A proxy that doesn't let WebSockets through: this tab writes as before, without the others.
    if (first && this.attempt >= 2) return this.stop('alone')
    if (!first) this.state.status = 'offline'
    this.reconnect()
  }
  private reconnect(delay = Math.min(10_000, 400 * 2 ** this.attempt++) * (0.7 + Math.random() * 0.6)) {
    if (this.closed) return
    clearTimeout(this.retry)
    this.retry = setTimeout(() => void this.connect(), delay)
  }
  private online = () => {
    this.attempt = 0
    if (!this.socket && !this.closed) this.reconnect(0)
  }
  private offline = () => {
    if (this.socket) this.lost(this.socket)
  }
  /** Closing the page, or putting it away on a phone: the last words go now, as there may be no later. */
  private leaving = () => {
    if (this.outbox.length) this.send()
  }
  private stop(status: ArticleLiveState['status']) {
    this.state.status = status
    this.close()
  }

  close() {
    if (this.closed) return
    this.send()
    this.closed = true
    this.drop()
    clearTimeout(this.retry)
    clearTimeout(this.firstWait)
    clearTimeout(this.sending)
    clearTimeout(this.telling)
    window.removeEventListener('online', this.online)
    window.removeEventListener('offline', this.offline)
    window.removeEventListener('pagehide', this.leaving)
    document.removeEventListener('visibilitychange', this.leaving)
    for (const done of this.waiting) done(false)
    this.awareness.destroy()
  }
}
