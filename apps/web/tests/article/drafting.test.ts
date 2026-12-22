import { readdirSync, readFileSync } from 'node:fs'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema.ts'
import { articlePage } from '../../server/utils/article-queries.ts'
import { ARTICLE_EXCERPT, articleExcerpt, articlesForDraft } from '../../server/utils/reply-articles.ts'
import { tellingWords } from '../../shared/utils/articles.ts'

async function database() {
  const client = createClient({ url: ':memory:' })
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

let db: Awaited<ReturnType<typeof database>>
beforeEach(async () => {
  db = await database()
  await db.insert(schema.articles).values([
    {
      id: 1,
      title: 'Invoice export SECRET-TITLE',
      body: 'Export invoices as CSV. SECRET-CHANGE',
      publishedTitle: 'Export your invoices',
      publishedBody: 'Choose Export, then CSV. The currency column is included.',
      publishedAt: new Date(),
    },
    { id: 2, title: 'Invoice export runbook', body: 'SECRET-RUNBOOK: rerun the export job for the currency column.' },
    {
      id: 3,
      title: 'Opening hours',
      body: 'Nine to five',
      publishedTitle: 'Opening hours',
      publishedBody: 'Nine to five',
    },
  ])
})

const link = (path: string) => `https://tickets.example.com${path}`
const about = ['Invoice export has no currency', 'Hello, the currency column is missing in the export']

describe('articles for a draft', () => {
  it('gives a customer reply only what the help centre shows', async () => {
    const { shown, texts, rule } = await articlesForDraft(db, about, false, link)
    expect(shown).toEqual([
      { id: 1, title: 'Export your invoices', published: true, path: '/help/export-your-invoices-1' },
    ])
    expect(texts[0]).toContain('Link: https://tickets.example.com/help/export-your-invoices-1')
    expect(texts[0]).toContain('The currency column is included.')
    expect(JSON.stringify({ shown, texts, rule })).not.toContain('SECRET')
  })

  it('never finds an article for a customer reply by its unpublished words', async () => {
    const { shown } = await articlesForDraft(db, ['secret-title secret-change', 'secret-runbook rerun'], false, link)
    expect(shown).toEqual([])
  })

  it('gives an internal note the team’s articles, and says which are internal', async () => {
    const { shown, texts } = await articlesForDraft(db, about, true, link)
    expect(shown.map(({ id, published, path }) => ({ id, published, path }))).toEqual(
      expect.arrayContaining([
        { id: 1, published: true, path: '/articles/1' },
        { id: 2, published: false, path: '/articles/2' },
      ]),
    )
    expect(texts.find((text) => text.includes('SECRET-RUNBOOK'))).toContain('Internal: not published.')
  })

  it('finds an article by one word of its title, or three of its text, not fewer', async () => {
    const ids = async (text: string) => (await articlesForDraft(db, [text], false, link)).shown.map(({ id }) => id)
    expect(await ids('Which hours are you around on Sunday?')).toEqual([3])
    expect(await ids('Choose a CSV column')).toEqual([1])
    expect(await ids('A CSV column')).toEqual([])
  })

  it('adds nothing when no article fits', async () => {
    for (const words of [['The printer is on fire'], ['Hello, can you help me please?'], ['']])
      expect(await articlesForDraft(db, words, true, link)).toEqual({ shown: [], texts: [], rule: '' })
  })

  it('takes at most three articles', async () => {
    await db
      .insert(schema.articles)
      .values([4, 5, 6, 7].map((id) => ({ id, title: `Invoice export ${id}`, body: 'x'.repeat(50_000) })))
    const { texts } = await articlesForDraft(db, about, true, link)
    expect(texts).toHaveLength(3)
    for (const text of texts) expect(text.length).toBeLessThan(ARTICLE_EXCERPT + 200)
  })
})

describe('the part of a long article', () => {
  it('starts at the paragraph with the most of the words', () => {
    const body = `${'Intro. '.repeat(100)}\n\n${'Other. '.repeat(100)}\n\nReset the password here.\n\n${'End. '.repeat(100)}`
    const part = articleExcerpt(body, ['reset', 'password'], 200)
    expect(part).toContain('Reset the password here.')
    expect(part.startsWith('[…]')).toBe(true)
    expect(part.endsWith('[…]')).toBe(true)
  })
  it('is the whole text when it is short', () => {
    expect(articleExcerpt(' Short. ', ['reset'], 200)).toBe('Short.')
  })
})

describe('the words of a ticket', () => {
  it('leaves out small talk, addresses and repeats, and takes the title’s first', () => {
    expect(
      tellingWords([
        'Can’t export invoices',
        'Hello, please see https://example.com/invoice or ask jane@example.com. Export fails',
      ]),
    ).toEqual(['export', 'invoices', 'see', 'ask', 'fails'])
  })
})

describe('the page of articles the API answers', () => {
  const page = { page: 1, pageSize: 20 }
  const ids = async (input: Omit<Parameters<typeof articlePage>[1], 'page' | 'pageSize'>) =>
    (await articlePage(db, { ...input, ...page })).rows.map((row) => row.id)

  it('tells published articles from internal ones', async () => {
    expect(await ids({})).toEqual([1, 2, 3])
    expect(await ids({ status: 'published' })).toEqual([1, 3])
    expect(await ids({ status: 'internal' })).toEqual([2])
  })
  it('searches only the published text for published articles', async () => {
    expect(await ids({ q: 'secret-change' })).toEqual([1])
    expect(await ids({ q: 'secret-change', status: 'published' })).toEqual([])
    expect(await ids({ q: 'currency', status: 'published' })).toEqual([1])
    expect(await ids({ q: '?' })).toEqual([])
  })
  it('counts every match, whatever the page', async () => {
    const { rows, total } = await articlePage(db, { page: 2, pageSize: 2 })
    expect(rows.map((row) => row.id)).toEqual([3])
    expect(total).toBe(3)
  })
})
