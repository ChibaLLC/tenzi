/** The knowledge base (rfcs/0008-knowledge-base.md): shapes and rules shared by the server and the pages. */
export const ARTICLE_TITLE_MAX = 200
export const ARTICLE_BODY_MAX = 200_000
export const ARTICLE_MAX_DEPTH = 8

/** An article in the team's list, without its text. */
export interface ArticleItem {
  id: number
  parentId: number | null
  title: string
  published: boolean
  /** Published, and changed since. */
  changed: boolean
}

export interface ArticleDTO extends ArticleItem {
  body: string
  revision: number
  updatedAt: string | number | Date
  updatedByName: string | null
  /** Address in the help centre while it is published. */
  publicPath: string | null
}

/** To the team, after a change. `revision` is null when the article is gone or only the list changed. */
export interface ArticleChange {
  id: number
  revision: number | null
  byId: string
  byName: string
  /** The article as the list shows it, after a save or a publish: the list changes without loading it again. */
  item?: ArticleItem
}

/** An article in the help centre. Never names who wrote it. */
export interface PublicArticleItem {
  id: number
  parentId: number | null
  title: string
  path: string
}
export interface PublicArticleDTO extends PublicArticleItem {
  body: string
  updatedAt: string | number | Date
}

/** An article the AI was given for a draft: shown to the person who asked (server/utils/reply-articles.ts). */
export interface DraftArticle {
  id: number
  title: string
  published: boolean
  /** In the help centre for a reply, in the knowledge base for an internal note. */
  path: string
}

export type ArticleNode<T> = T & { children: ArticleNode<T>[] }

/** A list in order as a tree. Items whose parent isn't in the list are at the top. */
export function articleTree<T extends { id: number; parentId: number | null }>(items: T[]): ArticleNode<T>[] {
  const nodes = new Map(items.map((item) => [item.id, { ...item, children: [] as ArticleNode<T>[] }]))
  const top: ArticleNode<T>[] = []
  for (const node of nodes.values()) (nodes.get(node.parentId ?? 0)?.children ?? top).push(node)
  return top
}

/** An article and everything in it, by id. */
export function articleFamily(items: { id: number; parentId: number | null }[], id: number) {
  const family = new Set([id])
  for (let size = 0; size !== family.size;) {
    size = family.size
    for (const item of items) if (item.parentId && family.has(item.parentId)) family.add(item.id)
  }
  return family
}

/** How many levels down an article is: 1 at the top. */
export function articleDepth(items: { id: number; parentId: number | null }[], id: number | null) {
  const parents = new Map(items.map((item) => [item.id, item.parentId]))
  let depth = 0
  for (let at = id; at && depth <= items.length; at = parents.get(at) ?? null) depth++
  return depth
}

/** `/help/reset-your-password-12`: readable, and still found by its number after the title changes. */
export function publicArticlePath(id: number, title: string) {
  const slug = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  return `/help/${slug ? `${slug}-` : ''}${id}`
}

/** The number at the end of a help centre address. */
export function articleIdFromSlug(slug: string) {
  const match = slug.match(/(?:^|-)(\d{1,12})$/)
  return match ? Number(match[1]) : null
}

/**
 * The words to search for: at most eight, without the ones too short to say anything. `_` splits words, because the
 * editor writes `ERR_TIMEOUT` as `ERR\_TIMEOUT`.
 */
export function searchWords(text: string) {
  return [...new Set(allWords(text))].filter((word) => word.length > 1).slice(0, 8)
}
const allWords = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []

/** Cloudflare D1 refuses a LIKE pattern longer than 50 bytes. */
const LIKE_PATTERN_BYTES = 50

/**
 * The LIKE patterns that find a word, any one of them enough. The database ignores case only for A to Z, so a word with
 * other letters is also looked for with a capital and in capitals: `пароль`, `Пароль`, `ПАРОЛЬ`. A long word is cut to
 * what the database accepts, which finds the same and a little more.
 */
export function wordPatterns(word: string) {
  const forms = /\P{ASCII}/u.test(word)
    ? [word, word.charAt(0).toUpperCase() + word.slice(1), word.toUpperCase()]
    : [word]
  return [...new Set(forms)].map((form) => {
    let pattern = ''
    let bytes = 2
    for (const char of form) {
      const escaped = /[%_\\]/.test(char) ? `\\${char}` : char
      const size = new TextEncoder().encode(escaped).length
      if (bytes + size > LIKE_PATTERN_BYTES) break
      pattern += escaped
      bytes += size
    }
    return `%${pattern}%`
  })
}

/** Words that appear in any question, so they shouldn't bring up an article by themselves. */
const COMMON = new Set(
  'the and for not can cant with how what when why who where does dont did are was were you your our but have has had this that from get got out into will wont all any its it’s i’m help please issue problem'.split(
    ' ',
  ),
)
export function questionWords(text: string) {
  return searchWords(text).filter((word) => word.length > 2 && !COMMON.has(word))
}

/** Words of a message that say nothing about its subject. */
const POLITE = new Set(
  'hello dear thanks thank regards kind best sincerely would could should just some been being there they them then than also still about after before because want need tried trying cannot'.split(
    ' ',
  ),
)
/**
 * The words that say what a ticket is about, those of the first text first, at most twelve. Unlike `questionWords`, it
 * takes whole messages: addresses and small talk don't count.
 */
export function tellingWords(texts: string[]) {
  const words = texts.flatMap((text) => allWords(text.replace(/https?:\/\/\S+|\S+@\S+/g, ' ')))
  return [...new Set(words)]
    .filter((word) => {
      const plain = word.replace(/['’]/g, '')
      return plain.length > 2 && !COMMON.has(plain) && !POLITE.has(plain)
    })
    .slice(0, 12)
}

/** `@name`s in a text, outside code. The editor writes `@jane_doe` as `@jane\_doe`. */
export function mentionedNames(text: string) {
  const plain = text.replace(/```[\s\S]*?(```|$)|`[^`\n]*`/g, ' ').replaceAll('\\_', '_')
  return new Set(
    [...plain.matchAll(/(?:^|[\s([{>*_~])@([\w.-]{1,64})/g)].map((m) => m[1]!.replace(/[.-]+$/, '').toLowerCase()),
  )
}

/** Where an article is dropped, seen from the row it is dropped on. */
export type ArticleDropPlace = 'before' | 'inside' | 'after'

/** The new place of an article dropped on another: its parent, and its order without the article itself. */
export function dropPlace(
  items: { id: number; parentId: number | null }[],
  id: number,
  target: number,
  place: ArticleDropPlace,
) {
  const others = items.filter((item) => item.id !== id)
  const on = others.find((item) => item.id === target)
  if (!on || articleFamily(items, id).has(target)) return null
  if (place === 'inside') return { parentId: on.id, index: others.filter((item) => item.parentId === on.id).length }
  const siblings = others.filter((item) => item.parentId === on.parentId)
  return { parentId: on.parentId, index: siblings.indexOf(on) + (place === 'after' ? 1 : 0) }
}

/**
 * The place one up (`-1`) or one down (`1`) among the articles with the same parent: its parent, and its order without
 * the article itself. Null at either end.
 */
export function shiftPlace(items: { id: number; parentId: number | null }[], id: number, by: -1 | 1) {
  const item = items.find((other) => other.id === id)
  if (!item) return null
  const siblings = items.filter((other) => other.parentId === item.parentId)
  const index = siblings.indexOf(item) + by
  return index < 0 || index >= siblings.length ? null : { parentId: item.parentId, index }
}

/**
 * The list after a teammate's change, when the change says enough: a saved or published article that is already in it.
 * Null when the list must be loaded again: an article added, moved or deleted.
 */
export function applyArticleChange(items: ArticleItem[], change: ArticleChange): ArticleItem[] | null {
  const { item } = change
  if (!item || !items.some((other) => other.id === item.id)) return null
  return items.map((other) => (other.id === item.id ? item : other))
}
