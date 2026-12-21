import type { H3Event } from 'h3'
import { and, asc, desc, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import { db, schema } from 'hub:db'

/** The knowledge base (rfcs/0008-knowledge-base.md). */
const a = schema.articles
export type ArticleRow = typeof a.$inferSelect

/** File addresses are kept without the base path, so articles survive a move to another one. */
export function storedBody(body: string) {
  const files = sitePath('/files/')
  return files === '/files/' ? body : body.replaceAll(`](${files}`, '](/files/')
}
export function shownBody(body: string) {
  const files = sitePath('/files/')
  return files === '/files/' ? body : body.replaceAll('](/files/', `](${files}`)
}

const changed = sql<number>`(${a.publishedBody} is not null and (${a.publishedBody} <> ${a.body} or ${a.publishedTitle} <> ${a.title}))`
const itemColumns = {
  id: a.id,
  parentId: a.parentId,
  title: a.title,
  published: sql<number>`${a.publishedBody} is not null`,
  changed,
}
const toItem = (row: { id: number; parentId: number | null; title: string; published: number; changed: number }) => ({
  ...row,
  published: !!row.published,
  changed: !!row.changed,
})

/** Every article, in order, without its text. */
export async function articleList(): Promise<ArticleItem[]> {
  const rows = await db.select(itemColumns).from(a).orderBy(asc(a.position), asc(a.id))
  return rows.map(toItem)
}

export async function loadArticle(id: number) {
  const article = await db.query.articles.findFirst({ where: eq(a.id, id) })
  if (!article) throw createError({ status: 404, message: 'Article not found' })
  return article
}

export async function articleDTO(row: ArticleRow): Promise<ArticleDTO> {
  const published = row.publishedBody !== null
  const names = await namesFor([row.updatedById])
  return {
    id: row.id,
    parentId: row.parentId,
    title: row.title,
    body: shownBody(row.body),
    revision: row.revision,
    published,
    changed: published && (row.publishedBody !== row.body || row.publishedTitle !== row.title),
    updatedAt: row.updatedAt,
    updatedByName: row.updatedById ? (names.get(row.updatedById) ?? null) : null,
    publicPath: published ? publicArticlePath(row.id, row.publishedTitle ?? '') : null,
  }
}

/** Tells everyone on the team who has the knowledge base open. */
export function announceArticle(event: H3Event, by: PublicUser, id: number, revision: number | null) {
  publish(event, channels.members, { type: 'article.updated', body: { id, revision, byId: by.id, byName: by.name } })
}

/** Refuses a place that is inside the article itself, gone, or too deep. */
export function checkArticlePlace(items: ArticleItem[], parentId: number | null, id?: number) {
  if (parentId === null) return
  if (!items.some((item) => item.id === parentId)) throw createError({ status: 404, message: 'That article is gone' })
  const family = id ? articleFamily(items, id) : new Set<number>()
  if (family.has(parentId)) throw createError({ status: 400, message: 'An article can’t go inside itself' })
  const own = id ? Math.max(...[...family].map((x) => articleDepth(items, x))) - articleDepth(items, id) + 1 : 1
  if (articleDepth(items, parentId) + own > ARTICLE_MAX_DEPTH) {
    throw createError({ status: 400, message: `Articles can be at most ${ARTICLE_MAX_DEPTH} levels deep` })
  }
}

/** Puts an article at `index` among those with the same parent. */
export async function placeArticle(items: ArticleItem[], id: number, parentId: number | null, index: number) {
  const siblings = items.filter((item) => item.parentId === parentId && item.id !== id).map((item) => item.id)
  siblings.splice(Math.min(index, siblings.length), 0, id)
  await db.update(a).set({ parentId }).where(eq(a.id, id))
  // One statement per group of rows, so a long list stays within D1's limits.
  for (const [start, group] of chunk(siblings, 30).entries()) {
    const order = sql.join(
      group.map((x, i) => sql`when ${x} then ${start * 30 + i}`),
      sql` `,
    )
    await db
      .update(a)
      .set({ position: sql`case ${a.id} ${order} end` })
      .where(inArray(a.id, group))
  }
}

/** Notifies teammates named in the new text and not in the old one. */
export async function notifyArticleMentions(event: H3Event, by: PublicUser, before: string, after: ArticleRow) {
  const known = mentionedNames(before)
  const names = [...mentionedNames(after.body)].filter((name) => !known.has(name)).slice(0, 50)
  if (!names.length) return
  const people = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.isGuest, false),
        inArray(schema.users.role, [...INTERNAL_ROLES]),
        inArray(sql`lower(${schema.users.name})`, names),
      ),
    )
  const ids = await withoutSuspended(people.map((p) => p.id).filter((id) => id !== by.id))
  await notify(event, ids, {
    type: 'mention',
    message: `${by.name} mentioned you in “${after.title || 'Untitled'}”`,
    link: `/articles/${after.id}`,
  })
}

/** Deletes an article and everything in it. Returns their ids. */
export async function deleteArticle(id: number) {
  const ids = [...articleFamily(await articleList(), id)]
  const files = await takeAttachments(inList(schema.attachments.articleId, ids))
  // Those deepest down go first, so nothing is left pointing at a parent that is gone.
  for (const group of chunk(ids.toReversed(), 80)) await db.delete(a).where(inArray(a.id, group))
  await deleteBlobs(files)
  return ids
}

// --- Search ----------------------------------------------------------------------------------------------------------

type Fields = { title: typeof a.title | typeof a.publishedTitle; body: typeof a.body | typeof a.publishedBody }
const DRAFT: Fields = { title: a.title, body: a.body }
const PUBLISHED: Fields = { title: a.publishedTitle, body: a.publishedBody }

/** Best match first: a word in the title counts three times as much as one in the text. */
function matching(fields: Fields, words: string[], every: boolean) {
  const hit = (word: string) => or(likeText(fields.title, word), likeText(fields.body, word))
  const score = sql.join(
    words.map(
      (w) => sql`(case when ${likeText(fields.title, w)} then 3 when ${likeText(fields.body, w)} then 1 else 0 end)`,
    ),
    sql` + `,
  )
  return { where: every ? and(...words.map(hit)) : or(...words.map(hit)), score }
}

export async function searchArticles(q: string, limit: number): Promise<ArticleItem[]> {
  const words = searchWords(q)
  if (!words.length) return []
  const { where, score } = matching(DRAFT, words, true)
  const rows = await db.select(itemColumns).from(a).where(where).orderBy(desc(score), desc(a.updatedAt)).limit(limit)
  return rows.map(toItem)
}

// --- Help centre -------------------------------------------------------------------------------------------------------

const publicColumns = { id: a.id, parentId: a.parentId, title: a.publishedTitle }
const toPublicItem = (row: { id: number; parentId: number | null; title: string | null }): PublicArticleItem => {
  const title = row.title || 'Untitled'
  return { id: row.id, parentId: row.parentId, title, path: publicArticlePath(row.id, title) }
}

/**
 * Published articles in order. One inside an unpublished article moves up to the nearest published one, and nothing in
 * the answer tells that something in between exists.
 */
export async function publicArticleList(): Promise<PublicArticleItem[]> {
  const rows = await db
    .select({ ...publicColumns, published: sql<number>`${a.publishedBody} is not null` })
    .from(a)
    .orderBy(asc(a.position), asc(a.id))
  const byId = new Map(rows.map((row) => [row.id, row]))
  const publicParent = (parentId: number | null) => {
    let at = parentId ? byId.get(parentId) : undefined
    for (let i = 0; at && !at.published && i < rows.length; i++) at = at.parentId ? byId.get(at.parentId) : undefined
    return at?.published ? at.id : null
  }
  return rows
    .filter((row) => row.published)
    .map((row) => toPublicItem({ ...row, parentId: publicParent(row.parentId) }))
}

export async function publicArticle(id: number): Promise<PublicArticleDTO | null> {
  const [row] = await db
    .select({ ...publicColumns, body: a.publishedBody, publishedAt: a.publishedAt })
    .from(a)
    .where(and(eq(a.id, id), isNotNull(a.publishedBody)))
  if (!row) return null
  const list = await publicArticleList()
  const item = list.find((x) => x.id === id) ?? toPublicItem({ ...row, parentId: null })
  return { ...item, body: shownBody(row.body!), updatedAt: row.publishedAt! }
}

/** `every`: all words must match (search); otherwise any of them (suggestions for a question). */
export async function searchPublicArticles(
  words: string[],
  limit: number,
  every: boolean,
): Promise<PublicArticleItem[]> {
  if (!words.length) return []
  const { where, score } = matching(PUBLISHED, words, every)
  // A long question that shares one word of its text with an article isn't about it.
  const enough: SQL | undefined = every ? undefined : sql`(${score}) >= ${Math.min(3, words.length + 1)}`
  const rows = await db
    .select(publicColumns)
    .from(a)
    .where(and(isNotNull(a.publishedBody), where, enough))
    .orderBy(desc(score), desc(a.publishedAt))
    .limit(limit)
  return rows.map((row) => ({ ...toPublicItem(row), parentId: null }))
}

/** Whether a file of an article is used in its published text. */
export async function publishedFile(file: { id: number; articleId: number | null }) {
  if (!file.articleId) return false
  const row = await db.query.articles.findFirst({
    where: eq(a.id, file.articleId),
    columns: { publishedBody: true },
  })
  return !!row?.publishedBody?.includes(`](/files/${file.id}/`)
}
