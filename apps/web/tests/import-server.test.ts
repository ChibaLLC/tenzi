// The importer's server side (server/utils/import.ts) on SQLite built from the migrations.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createClient } from '@libsql/client'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { SQLiteRaw } from 'drizzle-orm/sqlite-core/query-builders/raw'
import { describe, expect, it } from 'vitest'
import * as tables from '../server/db/schema.ts'
import {
  importAuditedRecently,
  importComments,
  importedFileOwner,
  importPeople,
  importPeopleBody,
  importTickets,
  knownFiles,
  type ImportDatabase,
} from '../server/utils/import.ts'

async function database() {
  const db = drizzle(createClient({ url: ':memory:' }))
  const dir = fileURLToPath(new URL('../server/db/migrations/sqlite/', import.meta.url))
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    for (const statement of readFileSync(dir + file, 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)) {
      await db.run(sql.raw(statement))
    }
  }
  await db.insert(tables.users).values({ id: 'admin', name: 'admin', role: 'admin', isGuest: false })
  return db as unknown as ImportDatabase & typeof db
}

const admin = { id: 'admin' }
const day = (n: number) => Date.UTC(2024, 0, n)
const ticket = (key: string, createdAt: number, extra: Record<string, unknown> = {}) => ({
  key,
  title: `Ticket ${key}`,
  body: '',
  status: 'Open' as const,
  urgency: 'Default' as const,
  requester: null,
  assignee: null,
  labels: [],
  createdAt,
  updatedAt: null,
  ...extra,
})
const comment = (key: string, ticketKey: string, createdAt: number) => ({
  key,
  ticket: ticketKey,
  parent: null,
  author: null,
  internal: false,
  body: `Comment ${key}`,
  createdAt,
})
const person = (key: string, extra: Record<string, unknown> = {}) =>
  importPeopleBody.parse({
    source: 'CSV',
    people: [{ key, name: `Person ${key}`, email: null, team: false, company: null, createdAt: null, ...extra }],
  })

describe('two files under one name', () => {
  it('are refused, rather than one file’s comments and files joining the other’s tickets', async () => {
    const db = await database()
    expect(await importTickets(db, { source: 'CSV', tickets: [ticket('1', day(1))] })).toEqual({ created: 1 })
    expect(await importComments(db, { source: 'CSV', comments: [comment('c1', '1', day(2))] })).toEqual({
      created: 1,
      missing: 0,
    })
    // The same file again is fine.
    expect(await importTickets(db, { source: 'CSV', tickets: [ticket('1', day(1))] })).toEqual({ created: 0 })
    expect(await importComments(db, { source: 'CSV', comments: [comment('c1', '1', day(2))] })).toMatchObject({
      created: 0,
    })
    // Another file with a ticket 1 of its own isn't.
    const other = await importTickets(db, { source: 'CSV', tickets: [ticket('2', day(5)), ticket('1', day(3))] })
    expect(other).toMatchObject({ status: 400, refused: expect.stringContaining('Ticket 1') })
    expect(await db.select().from(tables.tickets)).toHaveLength(1)
    const comments = await importComments(db, { source: 'CSV', comments: [comment('c1', '1', day(4))] })
    expect(comments).toMatchObject({ status: 400, refused: expect.stringContaining('Comment c1') })
    // Under another name it all comes in.
    expect(await importTickets(db, { source: 'Other', tickets: [ticket('1', day(3))] })).toEqual({ created: 1 })
  })

  it('refuse a person known by an ID only when it is someone else', async () => {
    const db = await database()
    const first = await importPeople(db, admin, person('id 7'))
    expect(first).toMatchObject({ created: 1 })
    expect(await importPeople(db, admin, person('id 7'))).toMatchObject({ created: 0 })
    expect(await importPeople(db, admin, person('id 7', { name: 'Somebody else' }))).toMatchObject({ status: 400 })
  })
})

describe('tickets', () => {
  it('come with their labels and followers, or not at all', async () => {
    const db = await database()
    await db.insert(tables.users).values({ id: 'jane', name: 'jane', role: 'external', isGuest: false })
    const input = {
      source: 'CSV',
      tickets: [ticket('1', day(1), { requester: 'jane', labels: ['Billing'] })],
    }
    await db.run(sql.raw(`CREATE TRIGGER fail BEFORE INSERT ON ticket_watchers BEGIN SELECT RAISE(ABORT, 'down'); END`))
    await expect(importTickets(db, input)).rejects.toThrow()
    expect(await db.select().from(tables.tickets)).toEqual([])
    await db.run(sql.raw('DROP TRIGGER fail'))

    expect(await importTickets(db, input)).toEqual({ created: 1 })
    const [row] = await db.select().from(tables.tickets)
    expect(await db.select().from(tables.ticketWatchers)).toMatchObject([{ ticketId: row!.id, userId: 'jane' }])
    const labels = await db
      .select({ name: tables.labels.name })
      .from(tables.ticketLabels)
      .innerJoin(tables.labels, eq(tables.labels.id, tables.ticketLabels.labelId))
    expect(labels).toEqual([{ name: 'Billing' }])
  })

  it('are written with statements Cloudflare D1 can batch: libsql also takes a raw `run`, D1 fails on it', async () => {
    const db = await database()
    let raw = -1
    const spy = new Proxy(db, {
      get: (target, name) =>
        name === 'batch'
          ? (queries: Parameters<ImportDatabase['batch']>[0]) => {
              raw = queries.filter((q: unknown) => q instanceof SQLiteRaw).length
              return target.batch(queries)
            }
          : Reflect.get(target, name, target),
    })
    expect(await importTickets(spy, { source: 'CSV', tickets: [ticket('1', day(1))] })).toEqual({ created: 1 })
    expect(raw).toBe(0)
  })

  it('leave labels and followers of tickets imported before alone', async () => {
    const db = await database()
    await db.insert(tables.users).values({ id: 'jane', name: 'jane', role: 'external', isGuest: false })
    const input = { source: 'CSV', tickets: [ticket('1', day(1), { requester: 'jane', labels: ['Billing'] })] }
    await importTickets(db, input)
    await db.delete(tables.ticketWatchers)
    await db.delete(tables.ticketLabels)
    expect(await importTickets(db, input)).toEqual({ created: 0 })
    expect(await db.select().from(tables.ticketWatchers)).toEqual([])
    expect(await db.select().from(tables.ticketLabels)).toEqual([])
  })
})

describe('files', () => {
  it('that are here already are known before anything is stored', async () => {
    const db = await database()
    await importTickets(db, { source: 'CSV', tickets: [ticket('1', day(1))] })
    const [row] = await db.select().from(tables.tickets)
    const fields = { source: 'CSV', key: 't 1 a.txt', ticket: '1' }
    expect(await importedFileOwner(db, fields)).toMatchObject({
      owner: { ticketId: row!.id },
      importKey: 'CSV:t 1 a.txt',
    })
    await db
      .insert(tables.attachments)
      .values({ pathname: 'x', name: 'a.txt', size: 1, ticketId: row!.id, importKey: 'CSV:t 1 a.txt' })
    expect(await importedFileOwner(db, fields)).toEqual({ known: true })
    expect(await importedFileOwner(db, { ...fields, key: 'other', ticket: '2' })).toEqual({ missing: true })
    expect(await knownFiles(db, { source: 'CSV', keys: ['t 1 a.txt', 't 1 b.txt'] })).toEqual(['t 1 a.txt'])
    expect(await knownFiles(db, { source: 'Other', keys: ['t 1 a.txt'] })).toEqual([])
  })
})

describe('people', () => {
  it('suspended in the old system come in suspended; teammates always do', async () => {
    const db = await database()
    const input = importPeopleBody.parse({
      source: 'Zendesk',
      people: [
        {
          key: '1',
          name: 'Banned',
          email: 'banned@example.com',
          team: false,
          suspended: true,
          company: null,
          createdAt: null,
        },
        { key: '2', name: 'Jane', email: 'jane@example.com', team: false, company: null, createdAt: null },
        { key: '3', name: 'Ada', email: 'ada@example.com', team: true, company: null, createdAt: null },
      ],
    })
    await importPeople(db, admin, input)
    const rows = await db
      .select({ email: tables.users.email, role: tables.users.role, suspendedAt: tables.users.suspendedAt })
      .from(tables.users)
      .where(sql`${tables.users.importKey} is not null`)
    expect(rows.map((r) => [r.email, r.role, !!r.suspendedAt])).toEqual([
      ['banned@example.com', 'external', true],
      ['jane@example.com', 'external', false],
      ['ada@example.com', 'viewer', true],
    ])
  })
})

describe('the audit log', () => {
  it('is checked for an entry from the last hour by the same admin for the same import', async () => {
    const db = await database()
    const now = Date.UTC(2026, 0, 1, 12)
    expect(await importAuditedRecently(db, 'CSV', 'admin', now)).toBe(false)
    const entry = (id: string, values: Partial<typeof tables.auditLog.$inferInsert>) =>
      db.insert(tables.auditLog).values({
        id,
        at: new Date(now - 60_000),
        actorType: 'person',
        actorId: 'admin',
        action: 'workspace.import_started',
        targetType: 'import',
        targetId: 'CSV',
        data: {},
        ...values,
      })
    await entry('1', { at: new Date(now - 2 * 3_600_000) })
    await entry('2', { actorId: 'someone' })
    await entry('3', { targetId: 'Zendesk' })
    expect(await importAuditedRecently(db, 'CSV', 'admin', now)).toBe(false)
    await entry('4', {})
    expect(await importAuditedRecently(db, 'CSV', 'admin', now)).toBe(true)
  })
})
