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

/** The words to search for: at most eight, without the ones too short to say anything. */
export function searchWords(text: string) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) ?? []
  return [...new Set(words)].filter((word) => word.length > 1).slice(0, 8)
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

/** `@name`s in a text, outside code. */
export function mentionedNames(text: string) {
  const plain = text.replace(/```[\s\S]*?(```|$)|`[^`\n]*`/g, ' ')
  return new Set(
    [...plain.matchAll(/(?:^|[\s([{>*_~])@([\w.-]{1,64})/g)].map((m) => m[1]!.replace(/[.-]+$/, '').toLowerCase()),
  )
}

/**
 * Whether `after`, what the editor made of `before`, still says the same. The editor drops what it doesn't know, such
 * as tables and task lists.
 */
export function keepsText(before: string, after: string) {
  const isTable = /^[ \t>]*\|?[ \t]*:?-{3,}:?[ \t]*\|/m
  if (isTable.test(before) && !isTable.test(after)) return false
  const words = (text: string) =>
    text
      // An address by itself comes back as a link to itself, and numbered lists are counted again.
      .replace(/\[([^\]\n]{1,2000})\]\(\1\)/g, '$1')
      .replace(/^[ \t>]*\d+[.)][ \t]/gm, ' ')
      .replace(/&(?:[a-z]+|#\d+);/gi, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, '')
  return words(before) === words(after)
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
