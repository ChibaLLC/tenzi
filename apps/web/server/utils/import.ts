import type { H3Event } from 'h3'
import { and, count, eq, gte, lt } from 'drizzle-orm'
import { ulid } from 'ulid'
import { z } from 'zod'
import { db, schema } from 'hub:db'

/**
 * The importer's server side (rfcs/0010-importer.md). Rows are written directly: no realtime, notifications, emails,
 * events, automations or timers. `import_key` is unique, so sending a row again changes nothing.
 */

const key = z.string().min(1).max(IMPORT_LIMITS.key)
const at = z.number().int().min(0).max(4_102_444_800_000)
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

const keyOf = (source: string, value: string) => `${source}:${value}`

// --- people ------------------------------------------------------------------------------------------------------------

/** The account of each person: found by key or email address, else added. Existing accounts are never changed. */
export async function importPeople(admin: { id: string }, input: z.output<typeof importPeopleBody>) {
  const u = schema.users
  const ids: Record<string, string> = {}
  let created = 0
  const known = new Map(
    (
      await db
        .select({ id: u.id, key: u.importKey })
        .from(u)
        .where(
          inList(
            u.importKey,
            input.people.map((p) => keyOf(input.source, p.key)),
          ),
        )
    ).map((r) => [r.key, r.id]),
  )
  const emails = [...new Set(input.people.flatMap((p) => p.email ?? []))]
  const byEmail = new Map<string, string>()
  if (emails.length) {
    const contacts = schema.emailContacts
    for (const r of await db.select().from(contacts).where(inList(contacts.address, emails)))
      byEmail.set(r.address, r.userId)
    for (const r of await db.select({ id: u.id, email: u.email }).from(u).where(inList(u.email, emails)))
      byEmail.set(r.email!, r.id)
  }
  const companies = await companyIds(input.people.flatMap((p) => p.company ?? []))

  for (const person of input.people) {
    const existing =
      known.get(keyOf(input.source, person.key)) ?? (person.email ? byEmail.get(person.email) : undefined)
    if (existing) {
      ids[person.key] = existing
      continue
    }
    const importKey = keyOf(input.source, person.key)
    const name = person.name.replaceAll('@', ' ').trim().slice(0, DISPLAY_NAME_MAX)
    const [row] = await db
      .insert(u)
      .values({
        id: ulid(),
        importKey,
        email: person.email,
        name: await uniqueUsername(person.name.split('@')[0], person.email?.split('@')[0]),
        displayName: name && !displayNameProblem(name) ? name : null,
        isGuest: false,
        companyId: person.company ? companies.get(person.company) : null,
        ...(person.createdAt && { createdAt: new Date(person.createdAt) }),
        // Someone who worked there keeps their name on their replies, but a file never lets anyone in.
        ...(person.team
          ? { role: 'viewer' as const, suspendedAt: new Date(), suspendedById: admin.id }
          : { role: 'external' as const }),
      })
      .onConflictDoNothing()
      .returning({ id: u.id })
    const id =
      row?.id ?? (await db.query.users.findFirst({ where: eq(u.importKey, importKey), columns: { id: true } }))?.id
    if (!id) throw createError({ status: 409, message: 'Somebody else changed people at the same moment. Try again.' })
    if (row) created++
    ids[person.key] = id
    if (person.email) byEmail.set(person.email, id)
  }
  return { ids, created }
}

async function companyIds(names: string[]) {
  const unique = [...new Set(names)]
  const c = schema.companies
  if (!unique.length) return new Map<string, number>()
  await inChunks(
    unique.map((name) => ({ name })),
    rowsPerInsert(c),
    (part) => db.insert(c).values(part).onConflictDoNothing().returning(),
  )
  return new Map((await db.select().from(c).where(inList(c.name, unique))).map((r) => [r.name, r.id]))
}

// --- tickets -------------------------------------------------------------------------------------------------------------

/** Accounts among `ids` that still exist. */
async function accounts(ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))]
  if (!wanted.length) return new Map<string, { role: UserRole; suspended: boolean; isGuest: boolean }>()
  const u = schema.users
  const rows = await db
    .select({ id: u.id, role: u.role, isGuest: u.isGuest, suspendedAt: u.suspendedAt })
    .from(u)
    .where(inList(u.id, wanted))
  return new Map(rows.map((r) => [r.id, { role: r.role, isGuest: r.isGuest, suspended: !!r.suspendedAt }]))
}

export async function importTickets(input: z.output<typeof importTicketsBody>) {
  const t = schema.tickets
  if (!input.tickets.length) return { created: 0 }
  const people = await accounts(input.tickets.flatMap((x) => [x.requester, x.assignee]))
  const labels = await labelIds(input.tickets.flatMap((x) => x.labels))
  const rows = input.tickets.map((x) => {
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
  const added = await inChunks(rows, rowsPerInsert(t), (part) =>
    db
      .insert(t)
      .values(part)
      .onConflictDoNothing({ target: t.importKey })
      .returning({ id: t.id, key: t.importKey, creatorId: t.creatorId }),
  )
  const labelsOf = new Map(input.tickets.map((x) => [keyOf(input.source, x.key), x.labels]))
  const links = added.flatMap((row) =>
    [...new Set(labelsOf.get(row.key!))].flatMap((name) =>
      labels.has(name) ? [{ ticketId: row.id, labelId: labels.get(name)! }] : [],
    ),
  )
  const watchers = added.flatMap((row) =>
    row.creatorId && !people.get(row.creatorId)?.suspended ? [{ ticketId: row.id, userId: row.creatorId }] : [],
  )
  await inChunks(links, rowsPerInsert(schema.ticketLabels), (part) =>
    db.insert(schema.ticketLabels).values(part).onConflictDoNothing().returning(),
  )
  await inChunks(watchers, rowsPerInsert(schema.ticketWatchers), (part) =>
    db.insert(schema.ticketWatchers).values(part).onConflictDoNothing().returning(),
  )
  return { created: added.length }
}

async function labelIds(names: string[]) {
  const unique = [...new Set(names)]
  const l = schema.labels
  if (!unique.length) return new Map<string, number>()
  await inChunks(
    unique.map((name) => ({ name })),
    rowsPerInsert(l),
    (part) => db.insert(l).values(part).onConflictDoNothing().returning(),
  )
  return new Map(
    (await db.select({ id: l.id, name: l.name }).from(l).where(inList(l.name, unique))).map((r) => [r.name, r.id]),
  )
}

// --- comments and files --------------------------------------------------------------------------------------------------

export async function importComments(input: z.output<typeof importCommentsBody>) {
  const c = schema.comments
  if (!input.comments.length) return { created: 0, missing: 0 }
  const tickets = await ticketsByKey(
    input.source,
    input.comments.map((x) => x.ticket),
  )
  const people = await accounts(input.comments.map((x) => x.author))
  // One by one within a batch only where a comment answers another one.
  const parents = new Map<string, { id: number; ticketId: number }>()
  const wanted = input.comments.flatMap((x) => (x.parent ? [keyOf(input.source, x.parent)] : []))
  const learn = (rows: { id: number; key: string | null; ticketId: number }[]) =>
    rows.forEach((r) => parents.set(r.key!, r))
  const columns = { id: c.id, key: c.importKey, ticketId: c.ticketId }
  if (wanted.length) learn(await db.select(columns).from(c).where(inList(c.importKey, wanted)))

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
      db.insert(c).values(some).onConflictDoNothing({ target: c.importKey }).returning(columns),
    )
    learn(added)
    created += added.length
  }
  await add(input.comments.filter((x) => !x.parent))
  for (const x of input.comments) if (x.parent) await add([x])
  return { created, missing }
}

async function ticketsByKey(source: string, keys: string[]) {
  const t = schema.tickets
  const wanted = [...new Set(keys)].map((k) => keyOf(source, k))
  if (!wanted.length) return new Map<string, number>()
  return new Map(
    (await db.select({ id: t.id, key: t.importKey }).from(t).where(inList(t.importKey, wanted))).map((r) => [
      r.key!,
      r.id,
    ]),
  )
}

/** Stores one file on the ticket or comment it belongs to. */
export async function importFile(file: File, input: z.output<typeof importFileFields>) {
  const a = schema.attachments
  const importKey = keyOf(input.source, input.key)
  const known = () => db.query.attachments.findFirst({ where: eq(a.importKey, importKey), columns: { id: true } })
  if (await known()) return { created: false, missing: false }

  let owner: { ticketId: number } | { commentId: number } | null = null
  let folder = ''
  if (input.comment) {
    const row = await db.query.comments.findFirst({
      where: eq(schema.comments.importKey, keyOf(input.source, input.comment)),
      columns: { id: true },
    })
    if (row) [owner, folder] = [{ commentId: row.id }, `comments/${row.id}`]
  } else if (input.ticket) {
    const row = await db.query.tickets.findFirst({
      where: eq(schema.tickets.importKey, keyOf(input.source, input.ticket)),
      columns: { id: true, reference: true },
    })
    if (row) [owner, folder] = [{ ticketId: row.id }, `tickets/${row.reference}`]
  }
  if (!owner) return { created: false, missing: true }

  const uploader = input.uploader && (await accounts([input.uploader])).has(input.uploader) ? input.uploader : null
  try {
    await storeAttachments(folder, [file], owner, uploader, {
      importKey,
      ...(input.createdAt && { createdAt: new Date(input.createdAt) }),
    })
  } catch (error) {
    // Another browser stored it at the same moment; storeAttachments removed our copy.
    if (await known()) return { created: false, missing: false }
    throw error
  }
  return { created: true, missing: false }
}

// --- the page ----------------------------------------------------------------------------------------------------------------

/** How many rows of this import are here already. */
export async function importedCounts(source: string): Promise<ImportCounts> {
  // Every key that starts with `source:` (`;` is the character after `:`).
  const [from, to] = [`${source}:`, `${source};`]
  const tables = { people: schema.users, tickets: schema.tickets, comments: schema.comments, files: schema.attachments }
  const counts = await Promise.all(
    Object.entries(tables).map(async ([kind, table]) => {
      const [row] = await db
        .select({ n: count() })
        .from(table)
        .where(and(gte(table.importKey, from), lt(table.importKey, to)))
      return [kind, row?.n ?? 0]
    }),
  )
  return Object.fromEntries(counts)
}

export const auditImport = (
  event: H3Event,
  action: 'workspace.import_started' | 'workspace.import_finished',
  source: string,
  data: Record<string, unknown>,
) => audit(event, action, { type: 'import', id: source, name: source }, data)
