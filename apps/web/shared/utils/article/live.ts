import { createDecoder, readVarString, readVarUint, readVarUint8Array } from 'lib0/decoding'
import { createEncoder, toUint8Array, writeVarString, writeVarUint, writeVarUint8Array } from 'lib0/encoding'

/**
 * What a browser and the server say to each other while an article is edited together
 * (rfcs/0011-article-coediting.md). Every message is one of these, in binary.
 */
export const ARTICLE_LIVE = {
  /** Goes up when the editor can hold something new. An older tab would drop it, so it isn't let in. */
  version: 1,
  maxMessage: 2_000_000,
  /** Of the Yjs document in base64. D1 holds at most 2 MB in a row. */
  maxState: 1_500_000,
} as const

export type ArticleKind = 'rich' | 'plain'
/** Why a connection ended for good, as its close code. */
export const ARTICLE_CLOSED = { signedOut: 4401, notAllowed: 4403, gone: 4404, outdated: 4409, refused: 4400 } as const
export type ArticleProblem = 'too_long' | 'not_saved'

export type ArticleMessage =
  /** Server: which history this is, and what it has of it. Comes first, and again whenever both must compare. */
  | { type: 'hello'; epoch: string; kind: ArticleKind; revision: number; vector: Uint8Array }
  /** Browser: what it has, to be sent the rest as `rest`. */
  | { type: 'have'; vector: Uint8Array }
  | { type: 'rest'; update: Uint8Array }
  /** Changes to the history `epoch`. A browser counts them in `count`, and the server says with `saved` up to where they are stored. */
  | { type: 'change'; epoch: string; count: number; update: Uint8Array }
  | { type: 'saved'; count: number; revision: number }
  /** Who is here, and where they are writing. */
  | { type: 'people'; update: Uint8Array }
  /** Server: this one closed the article. */
  | { type: 'left'; client: number }
  /** Server: somebody came; tell them you're here. */
  | { type: 'who' }
  | { type: 'problem'; code: ArticleProblem }

const TYPES = ['hello', 'have', 'rest', 'change', 'saved', 'people', 'left', 'who', 'problem'] as const

export function encodeArticleMessage(message: ArticleMessage) {
  const out = createEncoder()
  writeVarUint(out, TYPES.indexOf(message.type))
  if (message.type === 'hello' || message.type === 'change') writeVarString(out, message.epoch)
  if (message.type === 'hello') {
    writeVarString(out, message.kind)
    writeVarUint(out, message.revision)
  }
  if (message.type === 'change' || message.type === 'saved') writeVarUint(out, message.count)
  if (message.type === 'saved') writeVarUint(out, message.revision)
  if (message.type === 'left') writeVarUint(out, message.client)
  if (message.type === 'problem') writeVarString(out, message.code)
  if ('vector' in message) writeVarUint8Array(out, message.vector)
  if ('update' in message) writeVarUint8Array(out, message.update)
  return toUint8Array(out)
}

/** Null for anything that isn't a message. */
export function decodeArticleMessage(bytes: Uint8Array): ArticleMessage | null {
  try {
    const from = createDecoder(bytes)
    const type = TYPES[readVarUint(from)]
    switch (type) {
      case 'hello': {
        const epoch = readVarString(from)
        const kind = readVarString(from) === 'plain' ? 'plain' : 'rich'
        return { type, epoch, kind, revision: readVarUint(from), vector: readVarUint8Array(from) }
      }
      case 'have':
        return { type, vector: readVarUint8Array(from) }
      case 'rest':
      case 'people':
        return { type, update: readVarUint8Array(from) }
      case 'change':
        return { type, epoch: readVarString(from), count: readVarUint(from), update: readVarUint8Array(from) }
      case 'saved':
        return { type, count: readVarUint(from), revision: readVarUint(from) }
      case 'left':
        return { type, client: readVarUint(from) }
      case 'problem':
        return { type, code: readVarString(from) === 'too_long' ? 'too_long' : 'not_saved' }
      case 'who':
        return { type }
      default:
        return null
    }
  } catch {
    return null
  }
}
