import { and, asc, count, desc, isNotNull, isNull, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import { searchWords, wordPatterns } from '../../shared/utils/articles'
import { articles as a } from '../db/schema'
import { inList } from './sql-lists'

/**
 * The knowledge base's queries that need care on both databases (rfcs/0008-knowledge-base.md). They take the database,
 * so tests run them on SQLite.
 */
export type ArticleDatabase = BaseSQLiteDatabase<'async', any, any>

/**
 * Where an article's words match: every word (search) or any of them (suggestions), and a score that counts a word in
 * the title three times as much as one in the text. All the words go in one JSON parameter, so a long search stays far
 * under D1's 100 parameters, and each word is any of its patterns (see `wordPatterns`).
 */
export function articleMatch(fields: { title: SQLWrapper; body: SQLWrapper }, words: string[], every: boolean) {
  const groups = JSON.stringify(words.map(wordPatterns))
  const has = (column: SQLWrapper) =>
    sql`exists (select 1 from json_each(g.value) v where coalesce(${column}, '') like v.value escape '\\')`
  const either = sql`(${has(fields.title)} or ${has(fields.body)})`
  const where: SQL = every
    ? sql`not exists (select 1 from json_each(${groups}) g where not ${either})`
    : sql`exists (select 1 from json_each(${groups}) g where ${either})`
  const score = sql<number>`(select coalesce(sum(case when ${has(fields.title)} then 3 when ${has(fields.body)} then 1 else 0 end), 0) from json_each(${groups}) g)`
  return { where, score }
}

const TEAM_TEXT = { title: a.title, body: a.body }
const PUBLISHED_TEXT = { title: a.publishedTitle, body: a.publishedBody }

/**
 * A page of articles for the API, without their text. `published` searches what the help centre shows; otherwise the
 * team's text is searched.
 */
export async function articlePage(
  db: ArticleDatabase,
  input: { q?: string; status?: 'published' | 'internal'; page: number; pageSize: number },
) {
  const words = input.q ? searchWords(input.q) : []
  if (input.q && !words.length) return { rows: [], total: 0 }
  const published = input.status === 'published'
  const match = words.length ? articleMatch(published ? PUBLISHED_TEXT : TEAM_TEXT, words, true) : null
  const where = and(
    published ? isNotNull(a.publishedBody) : input.status === 'internal' ? isNull(a.publishedBody) : undefined,
    match?.where,
  )
  const rows = await db
    .select({
      id: a.id,
      parentId: a.parentId,
      title: a.title,
      publishedTitle: a.publishedTitle,
      published: sql<number>`${a.publishedBody} is not null`,
      changed: articleChanged,
      updatedAt: a.updatedAt,
    })
    .from(a)
    .where(where)
    .orderBy(...(match ? [desc(match.score), desc(a.updatedAt)] : [asc(a.position)]), asc(a.id))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize)
  const [total] = await db.select({ value: count() }).from(a).where(where)
  return { rows, total: total?.value ?? 0 }
}

/** Published, and changed since. */
export const articleChanged = sql<number>`(${a.publishedBody} is not null and (${a.publishedBody} <> ${a.body} or ${a.publishedTitle} <> ${a.title}))`

export interface RelevantArticle {
  id: number
  title: string
  body: string
  published: boolean
}

/**
 * The articles that fit any of a ticket's words best, with their text. Unless `internal`, only published ones, and only
 * the text that was published. One word in the title is enough, or three in the text, as for the help centre's suggestions.
 */
export async function relevantArticles(
  db: ArticleDatabase,
  words: string[],
  internal: boolean,
  limit: number,
): Promise<RelevantArticle[]> {
  if (!words.length) return []
  const text = internal ? TEAM_TEXT : PUBLISHED_TEXT
  const { where, score } = articleMatch(text, words, false)
  const rows = await db
    .select({ id: a.id, ...text, published: sql<number>`${a.publishedBody} is not null` })
    .from(a)
    .where(and(internal ? undefined : isNotNull(a.publishedBody), where, sql`${score} >= 3`))
    .orderBy(desc(score), desc(a.updatedAt), asc(a.id))
    .limit(limit)
  return rows.map((row) => ({ ...row, title: row.title ?? '', body: row.body ?? '', published: !!row.published }))
}

/** The place after the last article with the same parent, worked out as the row is written. */
export function nextArticlePosition(parentId: number | null): SQL {
  return sql`(select coalesce(max(p.position) + 1, 0) from articles p where p.parent_id is ${parentId})`
}

/**
 * Puts an article inside another, or at the top with `null`, unless that would put it inside itself: checked by the
 * database in the same statement, so two moves at once can't make a circle. Answers whether it moved.
 */
export async function setArticleParent(db: ArticleDatabase, id: number, parentId: number | null) {
  const inside =
    parentId === null
      ? sql`0`
      : sql`exists (
        with recursive up(id) as (
          select ${parentId} union select p.parent_id from articles p join up on p.id = up.id where p.parent_id is not null
        )
        select 1 from up where up.id = ${id}
      )`
  const moved = await db.all<{ id: number }>(
    sql`update articles set parent_id = ${parentId} where id = ${id} and not ${inside} returning id`,
  )
  return moved.length > 0
}

/** The address of a file in a text, as articles keep it (see `storedBody`). A bound number may arrive as `7.0`. */
const fileAddress = (id: SQLWrapper | number) => sql`'](/files/' || cast(${id} as integer) || '/'`

/** Whether a published article uses a file of the knowledge base: the public may then have it. */
export async function inPublishedArticle(db: ArticleDatabase, fileId: number) {
  const rows = await db.all(
    sql`select 1 from articles where published_body is not null and instr(published_body, ${fileAddress(fileId)}) > 0 limit 1`,
  )
  return rows.length > 0
}

/**
 * Before articles are deleted: their files that another article still uses, in its draft or published text (copied
 * there, or kept as a separate version), go to that article instead of being deleted. Answers how many moved.
 */
export async function keepFilesInUse(db: ArticleDatabase, doomed: number[]) {
  if (!doomed.length) return 0
  const used = await db.all<{ file: number; article: number }>(sql`
    select f.id as file, min(o.id) as article
    from attachments f join articles o
      on ${inList(sql`f.article_id`, doomed)} and not ${inList(sql`o.id`, doomed)}
      and (instr(o.body, ${fileAddress(sql`f.id`)}) > 0 or instr(coalesce(o.published_body, ''), ${fileAddress(sql`f.id`)}) > 0)
    group by f.id`)
  const byArticle = new Map<number, number[]>()
  for (const { file, article } of used) byArticle.set(article, [...(byArticle.get(article) ?? []), file])
  for (const [article, ids] of byArticle)
    await db.run(sql`update attachments set article_id = ${article} where ${inList(sql`id`, ids)}`)
  return used.length
}
