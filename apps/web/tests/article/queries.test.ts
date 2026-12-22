import { readdirSync, readFileSync } from 'node:fs'
import { createClient } from '@libsql/client'
import { asc, desc, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema.ts'
import {
  articleMatch,
  inPublishedArticle,
  keepFilesInUse,
  nextArticlePosition,
  setArticleParent,
} from '../../server/utils/article-queries.ts'
import { searchWords } from '../../shared/utils/articles.ts'

const a = schema.articles

/** A database made by the migrations, as a new workspace's. */
async function database() {
  const client = createClient({ url: ':memory:' })
  await client.execute('pragma foreign_keys = on')
  const dir = new URL('../../server/db/migrations/sqlite/', import.meta.url)
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    for (const statement of readFileSync(new URL(file, dir), 'utf8').split('--> statement-breakpoint')) {
      if (statement.trim()) await client.execute(statement)
    }
  }
  return drizzle(client)
}

describe('search', () => {
  it('finds words as people type them, whatever the case, the underscores or the length', async () => {
    const db = await database()
    await db.insert(a).values([
      { id: 1, title: 'Пароль забыт', body: 'Сбросьте его' },
      { id: 2, title: 'Öffnungszeiten', body: '' },
      { id: 3, title: 'Timeouts', body: 'Fix ERR\\_TIMEOUT by waiting' },
      { id: 4, title: 'Chinese', body: '如何重置我的帐户密码并重新登录系统' },
    ])
    const find = async (q: string) => {
      const { where, score } = articleMatch({ title: a.title, body: a.body }, searchWords(q), true)
      const rows = await db.select({ id: a.id }).from(a).where(where).orderBy(desc(score), asc(a.id))
      return rows.map((row) => row.id)
    }
    expect(await find('Пароль')).toEqual([1])
    expect(await find('пароль')).toEqual([1])
    expect(await find('Öffnungszeiten')).toEqual([2])
    expect(await find('ERR_TIMEOUT')).toEqual([3])
    expect(await find('如何重置我的帐户密码并重新登录系统')).toEqual([4])
    expect(await find('Пароль Öffnungszeiten')).toEqual([])
  })

  it('binds one parameter for every word, so D1’s limit of 100 is never near', async () => {
    const db = await database()
    const words = searchWords('one two three four five six seven eight')
    const { where, score } = articleMatch({ title: a.publishedTitle, body: a.publishedBody }, words, false)
    const query = db.select({ id: a.id }).from(a).where(where).orderBy(desc(score)).limit(3).toSQL()
    expect(query.params.length).toBeLessThan(10)
  })
})

describe('the tree', () => {
  it('refuses a move that would make a circle, even when the check before it passed', async () => {
    const db = await database()
    await db.insert(a).values([
      { id: 1, title: 'A' },
      { id: 2, title: 'B' },
    ])
    // Two moves at once: both were checked against the tree before either was written.
    expect(await setArticleParent(db, 1, 2)).toBe(true)
    expect(await setArticleParent(db, 2, 1)).toBe(false)
    expect(await setArticleParent(db, 1, 1)).toBe(false)
    const rows = await db.select({ id: a.id, parentId: a.parentId }).from(a).orderBy(a.id)
    expect(rows).toEqual([
      { id: 1, parentId: 2 },
      { id: 2, parentId: null },
    ])
    expect(await setArticleParent(db, 1, null)).toBe(true)
  })

  it('adds a new article after the last one, even when the order has gaps', async () => {
    const db = await database()
    await db.insert(a).values([
      { id: 1, title: 'Third', position: 2 },
      { id: 2, title: 'Fourth', position: 3 },
    ])
    const [added] = await db
      .insert(a)
      .values({ title: 'New', position: nextArticlePosition(null) })
      .returning()
    expect(added!.position).toBe(4)
    const [inside] = await db
      .insert(a)
      .values({ title: 'In', parentId: 1, position: nextArticlePosition(1) })
      .returning()
    expect(inside!.position).toBe(0)
  })
})

describe('files of articles', () => {
  const file = (id: number, articleId: number) => ({ id, articleId, pathname: `articles/${id}`, name: `${id}.png` })

  it('are public while any published article uses them', async () => {
    const db = await database()
    await db.insert(a).values([
      { id: 1, title: 'Draft', body: '![x](/files/7/x.png)' },
      { id: 2, title: 'Copy', body: '', publishedBody: 'See ![x](/files/7/x.png)' },
    ])
    await db.insert(schema.attachments).values(file(7, 1))
    expect(await inPublishedArticle(db, 7)).toBe(true)
    expect(await inPublishedArticle(db, 70)).toBe(false)
  })

  it('stay with an article that still uses them when theirs is deleted', async () => {
    const db = await database()
    await db.insert(a).values([
      { id: 1, title: 'Original', body: '![x](/files/7/x.png) ![y](/files/8/y.png)' },
      { id: 2, title: 'Mine (my version)', body: '![x](/files/7/x.png)' },
    ])
    await db.insert(schema.attachments).values([file(7, 1), file(8, 1)])
    expect(await keepFilesInUse(db, [1])).toBe(1)
    const rows = await db
      .select({ id: schema.attachments.id, articleId: schema.attachments.articleId })
      .from(schema.attachments)
      .orderBy(schema.attachments.id)
    expect(rows).toEqual([
      { id: 7, articleId: 2 },
      { id: 8, articleId: 1 },
    ])
    await db.delete(schema.attachments).where(eq(schema.attachments.articleId, 1))
    await db.delete(a).where(eq(a.id, 1))
  })
})
