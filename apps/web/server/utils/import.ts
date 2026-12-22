import type { H3Event } from 'h3'
import { and, count, desc, eq, gt, gte, lt, max, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { ulid } from 'ulid'
import { z } from 'zod'
import * as schema from '../db/schema'
import { INTERNAL_ROLES, TICKET_STATUSES, TICKET_URGENCIES } from '../../shared/utils/constants'
import { IMPORT_LIMITS, type ImportCounts } from '../../shared/utils/import'
import { DISPLAY_NAME_MAX, displayNameProblem } from '../../shared/utils/profile'
import type { UsageDatabase } from './managed/usage-counts'
import { inChunks, inList, rowsPerInsert } from './sql-lists'

/**
 * The importer's server side (rfcs/0010-importer.md). Rows are written directly: no realtime, notifications, emails,
 * events, automations or timers. `import_key` is unique, so sending a row again changes nothing.
 *
 * Explicit imports and the database as an argument, so tests/import.test.ts runs it on SQLite. A request that must be
 * refused answers `{ refused }`; the route turns that into an error.
 */

/** Either driver's database (libsql on Node, D1 on Workers): both run a batch as one transaction. */
export type ImportDatabase = UsageDatabase & {
  batch(queries: readonly [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]): Promise<unknown>
}

const key = z.string().min(1).max(IMPORT_LIMITS.key)
const at = z.number().int().min(0).max(IMPORT_LIMITS.latest)
const userId = z.string().max(64).nullable()
/** What the import is called: part of every key, so two systems' ticket 1 don't meet. */
export const importSource = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^:]+$/, 'Leave out the colon')

export const importPeopleBody = z.object({
  source: importSource,
  people: z
    .array(
      z.object({
        key,
        name: z.string().max(200),
        email: z.email().max(254).toLowerCase().nullable(),
        team: z.boolean(),
        /** Suspended in the old system: comes in suspended, so a file never lets them back in. */
        suspended: z.boolean().default(false),
        company: z.string().trim().min(1).max(200).nullable(),
        createdAt: at.nullable(),
      }),
    )
    .max(IMPORT_LIMITS.people),
})
export const importTicketsBody = z.object({
  source: importSource,
  tickets: z
    .array(
      z.object({
        key,
        title: z.string().trim().min(1).max(IMPORT_LIMITS.title),
        body: z.string().max(IMPORT_LIMITS.body),
        status: z.enum(TICKET_STATUSES),
        urgency: z.enum(TICKET_URGENCIES),
        requester: userId,
        assignee: userId,
        labels: z.array(z.string().trim().min(1).max(40)).max(IMPORT_LIMITS.labels),
        createdAt: at,
        updatedAt: at.nullable(),
      }),
    )
    .max(IMPORT_LIMITS.rows),
})
export const importCommentsBody = z.object({
  source: importSource,
  comments: z
    .array(
      z.object({
        key,
        ticket: key,
        parent: key.nullable(),
        author: userId,
        internal: z.boolean(),
        body: z.string().max(IMPORT_LIMITS.body),
        createdAt: at,
      }),
    )
    .max(IMPORT_LIMITS.rows),
})
export const importFileFields = z.object({
  source: importSource,
  key,
  ticket: key.optional(),
  comment: key.optional(),
  uploader: z.string().max(64).optional(),
  createdAt: z.coerce.number().pipe(at).optional(),
})
export const importKnownFilesBody = z.object({
  source: importSource,
  keys: z.array(key).max(IMPORT_LIMITS.knownFiles),
})

const keyOf = (source: string, value: string) => `${source}:${value}`
const isInternal = (u: { role: string; isGuest: boolean }) =>
  !u.isGuest && INTERNAL_ROLES.some((role) => role === u.role)
const otherImport = (source: string, what: string) =>
  `${what} already came in under the name “${source}” from another file. Give this import another name.`

// --- people ------------------------------------------------------------------------------------------------------------

/** A free username built from the hints, like `uniqueUsername` (server/utils/identities.ts). */
async function freeUsername(database: ImportDatabase, ...hints: (string | null | undefined)[]) {
  const clean = (v: string | null | undefined) =>
    (v ?? '')
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9_]/g, '')
      .slice(0, 24)
  let base = hints.map(clean).find((v) => v.length >= 3) ?? ''
  if (!base) base = `${hints.map(clean).find(Boolean) ?? ''}user`.slice(0, 24)
  const u = schema.users
  for (let attempt = 0; attempt < 30; attempt++) {
    const candidate =
      attempt === 0 ? base : `${base}${attempt < 10 ? attempt + 1 : Math.floor(1000 + Math.random() * 900_000)}`
    const [taken] = await database.select({ id: u.id }).from(u).where(eq(u.name, candidate)).limit(1)
    if (!taken) return candidate
  }
  return `${base.slice(0, 16)}${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`
}

/** The display name an imported person gets: null when the name can't be one. */
function shownName(value: string) {
  const name = value.replaceAll('@', ' ').trim().slice(0, DISPLAY_NAME_MAX)
  return name && !displayNameProblem(name) ? name : null
}

/** The account of each person: found by key or email address, else added. Existing accounts are never changed. */
export async function importPeople(
  database: ImportDatabase,
  admin: { id: string },
  input: z.output<typeof importPeopleBody>,
): Promise<{ ids: Record<string, string>; created: number } | { refused: string; status: number }> {
  const u = schema.users
  const ids: Record<string, string> = {}
  let created = 0
  const known = new Map(
    (
      await database
        .select({ id: u.id, key: u.importKey, email: u.email, displayName: u.displayName })
        .from(u)
        .where(
          inList(
            u.importKey,
            input.people.map((p) => keyOf(input.source, p.key)),
          ),
        )
    ).map((r) => [r.key!, r]),
  )
  // Someone without an address is known by their ID alone: under the same name another file's person 7 isn't ours.
  const clash = input.people.find((p) => {
    const row = known.get(keyOf(input.source, p.key))
    return row && !p.email && !row.email && row.displayName !== shownName(p.name)
  })
  if (clash) return { refused: otherImport(input.source, `Person ${clash.key}`), status: 400 }

  const emails = [...new Set(input.people.flatMap((p) => p.email ?? []))]
  const byEmail = new Map<string, string>()
  if (emails.length) {
    const contacts = schema.emailContacts
    for (const r of await database.select().from(contacts).where(inList(contacts.address, emails)))
      byEmail.set(r.address, r.userId)
    for (const r of await database.select({ id: u.id, email: u.email }).from(u).where(inList(u.email, emails)))
      byEmail.set(r.email!, r.id)
  }
  const companies = await companyIds(
    database,
    input.people.flatMap((p) => p.company ?? []),
  )

  for (const person of input.people) {
    const importKey = keyOf(input.source, person.key)
    const existing = known.get(importKey)?.id ?? (person.email ? byEmail.get(person.email) : undefined)
    if (existing) {
      ids[person.key] = existing
      continue
    }
    const [row] = await database
      .insert(u)
      .values({
        id: ulid(),
        importKey,
        email: person.email,
        name: await freeUsername(database, person.name.split('@')[0], person.email?.split('@')[0]),
        displayName: shownName(person.name),
        isGuest: false,
        companyId: person.company ? companies.get(person.company) : null,
        ...(person.createdAt && { createdAt: new Date(person.createdAt) }),
        // Someone who worked there keeps their name on their replies, but a file never lets anyone in.
        role: person.team ? ('viewer' as const) : ('external' as const),
        ...((person.team || person.suspended) && { suspendedAt: new Date(), suspendedById: admin.id }),
      })
      .onConflictDoNothing()
      .returning({ id: u.id })
    const [again] = row ? [row] : await database.select({ id: u.id }).from(u).where(eq(u.importKey, importKey)).limit(1)
    if (!again) return { refused: 'Somebody else changed people at the same moment. Try again.', status: 409 }
    if (row) created++
    ids[person.key] = again.id
    if (person.email) byEmail.set(person.email, again.id)
  }
  return { ids, created }
}

async function companyIds(database: ImportDatabase, names: string[]) {
  const unique = [...new Set(names)]
  const c = schema.companies
  if (!unique.length) return new Map<string, number>()
  await inChunks(
    unique.map((name) => ({ name })),
    rowsPerInsert(c),
    (part) => database.insert(c).values(part).onConflictDoNothing().returning(),
  )
  return new Map((await database.select().from(c).where(inList(c.name, unique))).map((r) => [r.name, r.id]))
}

// --- tickets -------------------------------------------------------------------------------------------------------------

/** Accounts among `ids` that still exist. */
async function accounts(database: ImportDatabase, ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))]
  if (!wanted.length) return new Map<string, { role: string; suspended: boolean; isGuest: boolean }>()
  const u = schema.users
  const rows = await database
    .select({ id: u.id, role: u.role, isGuest: u.isGuest, suspendedAt: u.suspendedAt })
    .from(u)
    .where(inList(u.id, wanted))
  return new Map(rows.map((r) => [r.id, { role: r.role, isGuest: r.isGuest, suspended: !!r.suspendedAt }]))
}

/**
 * Adds the tickets with their labels and followers in one transaction, so a failure leaves nothing half done for a
 * retry to skip. A ticket that is here already must be the same one: its time of creation never changes.
 */
export async function importTickets(
  database: ImportDatabase,
  input: z.output<typeof importTicketsBody>,
): Promise<{ created: number } | { refused: string; status: number }> {
  const t = schema.tickets
  if (!input.tickets.length) return { created: 0 }
  const keys = input.tickets.map((x) => keyOf(input.source, x.key))
  const here = new Map(
    (await database.select({ key: t.importKey, createdAt: t.createdAt }).from(t).where(inList(t.importKey, keys))).map(
      (r) => [r.key!, r.createdAt.getTime()],
    ),
  )
  const clash = input.tickets.find((x) => {
    const createdAt = here.get(keyOf(input.source, x.key))
    return createdAt !== undefined && createdAt !== x.createdAt
  })
  if (clash) return { refused: otherImport(input.source, `Ticket ${clash.key}`), status: 400 }
  const fresh = input.tickets.filter((x) => !here.has(keyOf(input.source, x.key)))
  if (!fresh.length) return { created: 0 }

  const people = await accounts(
    database,
    fresh.flatMap((x) => [x.requester, x.assignee]),
  )
  const labels = await labelIds(
    database,
    fresh.flatMap((x) => x.labels),
  )
  const rows = fresh.map((x) => {
    const changed = new Date(x.updatedAt ?? x.createdAt)
    const assignee = x.assignee ? people.get(x.assignee) : undefined
    return {
      importKey: keyOf(input.source, x.key),
      reference: ulid(),
      title: x.title,
      info: x.body || x.title,
      status: x.status,
      urgency: x.urgency,
      creatorId: x.requester && people.has(x.requester) ? x.requester : null,
      // Only someone who can still work on it.
      assigneeId: assignee && !assignee.suspended && isInternal(assignee) ? x.assignee : null,
      createdAt: new Date(x.createdAt),
      updatedAt: changed,
      resolvedAt: x.status === 'Resolved' || x.status === 'Closed' ? changed : null,
    }
  })
  // Rows added by this batch are the ones with these keys above the highest id now (ids only grow).
  const [{ top } = { top: null }] = await database.select({ top: max(t.id) }).from(t)
  const above = top ?? 0
  const links = fresh.flatMap((x) =>
    [...new Set(x.labels)].flatMap((name) =>
      labels.has(name) ? [{ k: keyOf(input.source, x.key), l: labels.get(name)! }] : [],
    ),
  )
  const followed = rows.filter((r) => r.creatorId && !people.get(r.creatorId)?.suspended).map((r) => r.importKey)
  const size = rowsPerInsert(t)
  const inserts = Array.from({ length: Math.ceil(rows.length / size) }, (_, i) =>
    database
      .insert(t)
      .values(rows.slice(i * size, (i + 1) * size))
      .onConflictDoNothing({ target: t.importKey }),
  )
  await database.batch([
    inserts[0]!,
    ...inserts.slice(1),
    // Built with the query builder: D1's batch can't take a raw `run`.
    database
      .insert(schema.ticketLabels)
      .select(
        sql`select t.id, json_extract(j.value, '$.l') from json_each(${JSON.stringify(links)}) j
      join ${t} t on t.import_key = json_extract(j.value, '$.k') and t.id > ${above}
      where true`,
      )
      .onConflictDoNothing(),
    database
      .insert(schema.ticketWatchers)
      .select(
        sql`select t.id, t.creator_id, unixepoch() * 1000 from ${t} t
      where t.import_key in (select value from json_each(${JSON.stringify(followed)})) and t.id > ${above}
      and t.creator_id is not null`,
      )
      .onConflictDoNothing(),
  ])
  const [added] = await database
    .select({ n: count() })
    .from(t)
    .where(and(inList(t.importKey, keys), gt(t.id, above)))
  return { created: added?.n ?? 0 }
}

async function labelIds(database: ImportDatabase, names: string[]) {
  const unique = [...new Set(names)]
  const l = schema.labels
  if (!unique.length) return new Map<string, number>()
  await inChunks(
    unique.map((name) => ({ name })),
    rowsPerInsert(l),
    (part) => database.insert(l).values(part).onConflictDoNothing().returning(),
  )
  return new Map(
    (await database.select({ id: l.id, name: l.name }).from(l).where(inList(l.name, unique))).map((r) => [
      r.name,
      r.id,
    ]),
  )
}

// --- comments and files --------------------------------------------------------------------------------------------------

export async function importComments(
  database: ImportDatabase,
  input: z.output<typeof importCommentsBody>,
): Promise<{ created: number; missing: number } | { refused: string; status: number }> {
  const c = schema.comments
  if (!input.comments.length) return { created: 0, missing: 0 }
  // Like tickets: a comment that is here already must be the same one, or another file's files would join it.
  const here = new Map(
    (
      await database
        .select({ key: c.importKey, createdAt: c.createdAt })
        .from(c)
        .where(
          inList(
            c.importKey,
            input.comments.map((x) => keyOf(input.source, x.key)),
          ),
        )
    ).map((r) => [r.key!, r.createdAt.getTime()]),
  )
  const clash = input.comments.find((x) => {
    const createdAt = here.get(keyOf(input.source, x.key))
    return createdAt !== undefined && createdAt !== x.createdAt
  })
  if (clash) return { refused: otherImport(input.source, `Comment ${clash.key}`), status: 400 }
  const tickets = await ticketsByKey(
    database,
    input.source,
    input.comments.map((x) => x.ticket),
  )
  const people = await accounts(
    database,
    input.comments.map((x) => x.author),
  )
  // One by one within a batch only where a comment answers another one.
  const parents = new Map<string, { id: number; ticketId: number }>()
  const wanted = input.comments.flatMap((x) => (x.parent ? [keyOf(input.source, x.parent)] : []))
  const learn = (rows: { id: number; key: string | null; ticketId: number }[]) =>
    rows.forEach((r) => parents.set(r.key!, r))
  const columns = { id: c.id, key: c.importKey, ticketId: c.ticketId }
  if (wanted.length) learn(await database.select(columns).from(c).where(inList(c.importKey, wanted)))

  let created = 0
  let missing = 0
  const add = async (part: typeof input.comments) => {
    const rows = part.flatMap((x) => {
      const ticketId = tickets.get(keyOf(input.source, x.ticket))
      if (!ticketId) {
        missing++
        return []
      }
      const parent = x.parent ? parents.get(keyOf(input.source, x.parent)) : undefined
      return [
        {
          importKey: keyOf(input.source, x.key),
          ticketId,
          parentId: parent?.ticketId === ticketId ? parent.id : null,
          authorId: x.author && people.has(x.author) ? x.author : null,
          internal: x.internal,
          body: x.body,
          createdAt: new Date(x.createdAt),
        },
      ]
    })
    const added = await inChunks(rows, rowsPerInsert(c), (some) =>
      database.insert(c).values(some).onConflictDoNothing({ target: c.importKey }).returning(columns),
    )
    learn(added)
    created += added.length
  }
  await add(input.comments.filter((x) => !x.parent))
  for (const x of input.comments) if (x.parent) await add([x])
  return { created, missing }
}

async function ticketsByKey(database: ImportDatabase, source: string, keys: string[]) {
  const t = schema.tickets
  const wanted = [...new Set(keys)].map((k) => keyOf(source, k))
  if (!wanted.length) return new Map<string, number>()
  return new Map(
    (await database.select({ id: t.id, key: t.importKey }).from(t).where(inList(t.importKey, wanted))).map((r) => [
      r.key!,
      r.id,
    ]),
  )
}

/** Which of these files are here already, so the page doesn't send them again. */
export async function knownFiles(database: ImportDatabase, input: z.output<typeof importKnownFilesBody>) {
  const a = schema.attachments
  if (!input.keys.length) return []
  const rows = await database
    .select({ key: a.importKey })
    .from(a)
    .where(
      inList(
        a.importKey,
        input.keys.map((k) => keyOf(input.source, k)),
      ),
    )
  const prefix = `${input.source}:`.length
  return rows.map((r) => r.key!.slice(prefix))
}

/**
 * Where an imported file goes: null when it's here already (`known`), or when its ticket or comment isn't. Asked
 * before the file is stored, so going on with an import never counts a file twice against the plan's storage.
 */
export async function importedFileOwner(database: ImportDatabase, input: z.output<typeof importFileFields>) {
  const a = schema.attachments
  const importKey = keyOf(input.source, input.key)
  const [known] = await database.select({ id: a.id }).from(a).where(eq(a.importKey, importKey)).limit(1)
  if (known) return { known: true as const }
  if (input.comment) {
    const c = schema.comments
    const [row] = await database
      .select({ id: c.id })
      .from(c)
      .where(eq(c.importKey, keyOf(input.source, input.comment)))
      .limit(1)
    if (row) return { owner: { commentId: row.id }, folder: `comments/${row.id}`, importKey }
  } else if (input.ticket) {
    const t = schema.tickets
    const [row] = await database
      .select({ id: t.id, reference: t.reference })
      .from(t)
      .where(eq(t.importKey, keyOf(input.source, input.ticket)))
      .limit(1)
    if (row) return { owner: { ticketId: row.id }, folder: `tickets/${row.reference}`, importKey }
  }
  return { missing: true as const }
}

/** The uploader, when that account still exists. */
export async function importedUploader(database: ImportDatabase, id: string | undefined) {
  return id && (await accounts(database, [id])).has(id) ? id : null
}

/** Whether a file with this key is here (another browser may have stored it at the same moment). */
export async function isKnownFile(database: ImportDatabase, importKey: string) {
  const a = schema.attachments
  return (await database.select({ id: a.id }).from(a).where(eq(a.importKey, importKey)).limit(1)).length > 0
}

// --- the page and the audit log ----------------------------------------------------------------------------------------

/** How many rows of this import are here already. */
export async function importedCounts(database: ImportDatabase, source: string): Promise<ImportCounts> {
  // Every key that starts with `source:` (`;` is the character after `:`).
  const [from, to] = [`${source}:`, `${source};`]
  const tables = { people: schema.users, tickets: schema.tickets, comments: schema.comments, files: schema.attachments }
  const counts = await Promise.all(
    Object.entries(tables).map(async ([kind, table]) => {
      const [row] = await database
        .select({ n: count() })
        .from(table)
        .where(and(gte(table.importKey, from), lt(table.importKey, to)))
      return [kind, row?.n ?? 0]
    }),
  )
  return Object.fromEntries(counts)
}

/** How often an import that writes rows is recorded, whether or not the page said it started. */
export const IMPORT_AUDIT_EVERY_MS = 60 * 60_000

/**
 * Whether `actorId`'s import `source` is in the audit log in the last hour. Each request that writes rows checks it,
 * so the log shows every import, even one sent to the API directly, without an entry per batch.
 */
export async function importAuditedRecently(
  database: ImportDatabase,
  source: string,
  actorId: string,
  now = Date.now(),
) {
  const a = schema.auditLog
  const [row] = await database
    .select({ id: a.id })
    .from(a)
    .where(
      and(
        inList(a.action, ['workspace.import_started', 'workspace.import_finished']),
        eq(a.targetType, 'import'),
        eq(a.targetId, source),
        eq(a.actorId, actorId),
        gte(a.at, new Date(now - IMPORT_AUDIT_EVERY_MS)),
      ),
    )
    .orderBy(desc(a.at))
    .limit(1)
  return !!row
}

/**
 * Records an import's start in the audit log unless it's there from the last hour (`importAuditedRecently`). Uses the
 * auto-imported `audit`, so unlike the rest of this file it only runs in the server.
 */
export async function auditImportOnce(event: H3Event, database: ImportDatabase, admin: { id: string }, source: string) {
  if (await importAuditedRecently(database, source, admin.id)) return
  await audit(event, 'workspace.import_started', { type: 'import', id: source, name: source }, { via: 'api' })
}

export const auditImport = (
  event: H3Event,
  action: 'workspace.import_started' | 'workspace.import_finished',
  source: string,
  data: Record<string, unknown>,
) => audit(event, action, { type: 'import', id: source, name: source }, data)
