import { TICKET_STATUSES, TICKET_URGENCIES, UPLOAD_LIMITS } from '../../../shared/utils/constants'
import type { TicketStatus, TicketUrgency } from '../../../shared/types'
import {
  IMPORT_LIMITS,
  type ImportComment,
  type ImportFile,
  type ImportFormat,
  type ImportPerson,
  type ImportTicket,
} from '../../../shared/utils/import'
import { parseCsv, type CsvRow } from './csv'
import { isZip, readZip, type ZipEntry } from './zip'

/** Turns the files an admin chose into rows to import (rfcs/0010-importer.md). Runs in the browser; sends nothing. */
export interface ReadableFile extends ImportFile {
  read(): Promise<Blob>
}
export interface ImportData {
  format: ImportFormat
  people: ImportPerson[]
  tickets: ImportTicket[]
  comments: ImportComment[]
  files: ReadableFile[]
  /** What can't be imported, or not as it was: "tickets.csv, line 4: no title". The first ones only. */
  problems: string[]
  problemCount: number
}
const SHOWN_PROBLEMS = 50

class Reading {
  people = new Map<string, ImportPerson>()
  tickets = new Map<string, ImportTicket>()
  comments = new Map<string, ImportComment>()
  files = new Map<string, ReadableFile>()
  problems: string[] = []
  problemCount = 0

  problem(text: string) {
    this.problemCount++
    if (this.problems.length < SHOWN_PROBLEMS) this.problems.push(text)
  }
  text(value: string, where: string) {
    const text = value.replaceAll('\r\n', '\n').trim()
    if (text.length <= IMPORT_LIMITS.body) return text
    this.problem(`${where}: the text is cut after ${IMPORT_LIMITS.body.toLocaleString('en')} characters`)
    return text.slice(0, IMPORT_LIMITS.body)
  }
  file(file: ReadableFile, where: string) {
    if (file.size > UPLOAD_LIMITS.maxBytes) {
      this.problem(`${where}: ${file.name} is larger than ${UPLOAD_LIMITS.maxSize}`)
    } else if (!file.size) this.problem(`${where}: ${file.name} is empty`)
    else this.files.set(file.key, file)
  }
  done(format: ImportFormat): ImportData {
    // A comment needs its ticket, a file its ticket or comment.
    for (const [key, c] of this.comments) {
      if (this.tickets.has(c.ticket)) continue
      this.comments.delete(key)
      this.problem(`Comment ${key}: there is no ticket ${c.ticket}`)
    }
    for (const [key, f] of this.files) {
      if (f.comment ? this.comments.has(f.comment) : f.ticket && this.tickets.has(f.ticket)) continue
      this.files.delete(key)
      this.problem(`${f.name}: its ticket or comment isn’t in the import`)
    }
    if (!this.tickets.size && !this.people.size) throw new Error('There is nothing to import in this file')
    return {
      format,
      people: [...this.people.values()],
      tickets: [...this.tickets.values()].sort((a, b) => a.createdAt - b.createdAt),
      comments: [...this.comments.values()].sort((a, b) => a.createdAt - b.createdAt),
      files: [...this.files.values()],
      problems: this.problems,
      problemCount: this.problemCount,
    }
  }
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
function titleOf(title: string, body: string) {
  const text = oneLine(title) || oneLine(body.split('\n').find((l) => l.trim()) ?? '')
  return text.length > IMPORT_LIMITS.title ? `${text.slice(0, IMPORT_LIMITS.title - 1)}…` : text
}
/** Never stricter on the server (zod's `z.email()`), so a row that passes here is taken there. */
function emailOf(value: string | null | undefined) {
  const email = value?.trim().toLowerCase() ?? ''
  const fits = /^[a-z0-9_+-](?:[a-z0-9_'+.-]*[a-z0-9_+-])?@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(email)
  return fits && !email.includes('..') && email.length <= 254 ? email : null
}
/** ISO 8601, a space for the T allowed. A time without a zone is UTC. Null for anything else: 05/01 has two meanings. */
export function timeOf(value: string): number | null {
  const match = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)\s*(Z|UTC|[+-]\d\d:?\d\d)?)?$/i.exec(
    value.trim(),
  )
  if (!match) return null
  const zone = !match[3] || /^(z|utc)$/i.test(match[3]) ? 'Z' : match[3].replace(/^(...)(\d\d)$/, '$1:$2')
  const time = Date.parse(`${match[1]}T${match[2] ?? '00:00'}${zone}`)
  return time >= 0 && time <= IMPORT_LIMITS.latest ? time : null
}

const STATUSES: Record<string, TicketStatus> = {
  new: 'Open',
  open: 'Open',
  in_progress: 'Open',
  pending: 'Pending',
  waiting: 'Pending',
  hold: 'Pending',
  on_hold: 'Pending',
  solved: 'Resolved',
  resolved: 'Resolved',
  done: 'Resolved',
  closed: 'Closed',
}
const URGENCIES: Record<string, TicketUrgency> = {
  default: 'Default',
  low: 'Default',
  normal: 'Default',
  medium: 'Default',
  high: 'Urgent',
  urgent: 'Urgent',
  critical: 'Emergency',
  emergency: 'Emergency',
}
const word = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')

/**
 * A text file's characters. UTF-8 (with or without a BOM) and UTF-16 with a BOM are read as they are. Anything else is
 * what Excel's "CSV (Comma delimited)" writes on Windows, Windows-1252: read as that, and said, so accents can be
 * checked before anything is imported.
 */
export async function textOf(file: Blob, name: string, reading: Pick<Reading, 'problem'>) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    reading.problem(`${name} isn’t UTF-8: it’s read as Windows-1252. Check the accents, or save it as CSV UTF-8`)
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

// --- choosing the format -------------------------------------------------------------------------------------------------

export async function readImport(files: File[]): Promise<ImportData> {
  const entries = new Map<string, ZipEntry>()
  // A name in two of the chosen files: Zendesk's exports may repeat one, so both are kept; elsewhere it's a mistake.
  const twice = new Set<string>()
  const add = (from: File, entry: ZipEntry) => {
    if (!entries.has(entry.name)) return void entries.set(entry.name, entry)
    twice.add(entry.name)
    entries.set(`${from.name}/${entry.name}`, { ...entry, name: `${from.name}/${entry.name}` })
  }
  for (const file of files) {
    if (await isZip(file)) for (const entry of (await readZip(file)).values()) add(file, entry)
    else add(file, { name: file.name, size: file.size, read: async () => file })
  }
  const names = [...entries.keys()]
  const zendesk = !names.some((n) => csvKind(n)) && names.some((n) => /\.(json|ndjson|jsonl)$/i.test(n))
  if (twice.size && !zendesk) {
    throw new Error(`${[...twice].join(', ')} ${twice.size === 1 ? 'is' : 'are'} in more than one of the files`)
  }
  if (entries.has('manifest.json') && names.some((n) => n.startsWith('tables/'))) return readTenzi(entries)
  if (names.some((n) => csvKind(n))) return readCsvFiles(entries)
  if (zendesk) return readZendesk(entries)
  if (names.some((n) => /\.csv$/i.test(n))) {
    throw new Error('Name the CSV files people.csv, tickets.csv, comments.csv and attachments.csv')
  }
  throw new Error('Choose CSV files, Zendesk’s JSON export or a Tenzi export')
}

// --- CSV -------------------------------------------------------------------------------------------------------------------

const CSV_KINDS = ['people', 'tickets', 'comments', 'attachments'] as const
type CsvKind = (typeof CSV_KINDS)[number]
const NEEDED: Record<CsvKind, string[]> = {
  people: ['email'],
  tickets: ['id', 'title', 'created_at'],
  comments: ['id', 'ticket', 'body', 'created_at'],
  attachments: ['file'],
}
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
function csvKind(path: string) {
  const name = baseName(path).toLowerCase()
  return CSV_KINDS.find((kind) => name === `${kind}.csv`)
}

async function readCsvFiles(entries: Map<string, ZipEntry>) {
  const reading = new Reading()
  const tables: Partial<Record<CsvKind, CsvRow[]>> = {}
  const columnsOf: Partial<Record<CsvKind, string[]>> = {}
  let folder = ''
  for (const [path, entry] of entries) {
    const kind = csvKind(path)
    if (!kind || tables[kind]) continue
    folder = path.slice(0, path.length - baseName(path).length)
    const { columns, rows } = parseCsv(await textOf(await entry.read(), `${kind}.csv`, reading))
    const missing = NEEDED[kind].filter((c) => !columns.includes(c))
    if (missing.length) throw new Error(`${kind}.csv has no column ${missing.join(', ')}`)
    tables[kind] = rows
    columnsOf[kind] = columns
  }
  type Get = (column: string) => string
  const each = (kind: CsvKind, add: (get: Get, where: string) => void) => {
    for (const row of tables[kind] ?? []) {
      add((column) => (row.values[column] ?? '').trim(), `${kind}.csv, line ${row.line}`)
    }
  }
  /** What every ticket and comment needs. */
  const basics = (get: Get, where: string, taken: { has(key: string): boolean }) => {
    const key = get('id')
    const createdAt = timeOf(get('created_at'))
    if (!key) reading.problem(`${where}: no ID`)
    else if (key.length > IMPORT_LIMITS.key) reading.problem(`${where}: the ID is too long`)
    else if (taken.has(key)) reading.problem(`${where}: ID ${key} is there twice`)
    else if (createdAt === null) reading.problem(`${where}: write the date as 2026-01-31T09:30:00Z`)
    else return { key, createdAt }
    return null
  }

  const byId = new Map<string, string>()
  each('people', (get, where) => {
    const email = emailOf(get('email'))
    if (get('email') && !email) reading.problem(`${where}: ${get('email')} isn’t an email address`)
    // The address is the key, so tickets can name people by it with or without this file.
    const key = email ?? (get('id') ? `id ${get('id')}` : '')
    if (!key) {
      if (!get('email')) reading.problem(`${where}: no email address or ID`)
      return
    }
    if (key.length > IMPORT_LIMITS.key) return reading.problem(`${where}: the ID is too long`)
    if (get('id')) byId.set(get('id'), key)
    if (reading.people.has(key)) return reading.problem(`${where}: ${email ?? get('id')} is there twice`)
    reading.people.set(key, {
      key,
      email,
      name: (get('name') || email?.split('@')[0] || get('id')).slice(0, 200),
      team: ['team', 'agent', 'admin', 'staff', 'member'].includes(word(get('role'))),
      suspended: false,
      company: get('company').slice(0, 200) || null,
      createdAt: timeOf(get('created_at')),
    })
  })
  /** People only named in the other files: on the team once they're seen working there (an assignee, a note). */
  const named = new Set<string>()
  const person = (value: string, where: string, team = false) => {
    if (!value) return null
    const known = byId.get(value)
    if (known) return known
    const email = emailOf(value)
    if (!email) {
      reading.problem(`${where}: ${value} isn’t in people.csv`)
      return null
    }
    const found = reading.people.get(email)
    if (!found) {
      named.add(email)
      const name = email.split('@')[0]!
      reading.people.set(email, { key: email, email, name, team, suspended: false, company: null, createdAt: null })
    } else if (team && named.has(email)) found.team = true
    return email
  }

  each('tickets', (get, where) => {
    const found = basics(get, where, reading.tickets)
    if (!found) return
    const body = reading.text(get('description'), where)
    const title = titleOf(get('title'), body)
    if (!title) return reading.problem(`${where}: no title`)
    const status = STATUSES[word(get('status'))]
    const urgency = URGENCIES[word(get('urgency'))]
    if (get('status') && !status) reading.problem(`${where}: status ${get('status')} becomes Open`)
    if (get('urgency') && !urgency) reading.problem(`${where}: urgency ${get('urgency')} becomes Normal`)
    reading.tickets.set(found.key, {
      ...found,
      title,
      body,
      status: status ?? 'Open',
      urgency: urgency ?? 'Default',
      requester: person(get('requester'), where),
      assignee: person(get('assignee'), where, true),
      labels: labelsOf(get('labels').split(/[;,]/)),
      updatedAt: timeOf(get('updated_at')),
    })
  })
  // Without the column nobody said which comments the customer may read: they all stay with the team.
  const noColumn = !!tables.comments?.length && !columnsOf.comments?.includes('internal')
  if (noColumn) {
    reading.problem(
      `comments.csv has no column internal: all ${tables.comments!.length.toLocaleString('en')} comments become internal notes`,
    )
  }
  each('comments', (get, where) => {
    const found = basics(get, where, reading.comments)
    if (!found) return
    // Only a note marked as one says its author worked there.
    const marked = ['true', 'yes', 'y', '1', 'internal'].includes(word(get('internal')))
    const internal = noColumn || marked
    // When in doubt, keep it from the customer.
    const unclear = !internal && !['', 'false', 'no', 'n', '0', 'public'].includes(word(get('internal')))
    if (unclear) reading.problem(`${where}: internal ${get('internal')} becomes yes`)
    reading.comments.set(found.key, {
      ...found,
      ticket: get('ticket'),
      parent: null,
      author: person(get('author'), where, marked),
      internal: internal || unclear,
      body: reading.text(get('body'), where),
    })
  })
  const authors = new Set([...reading.comments.values()].flatMap((c) => (c.author ? [c.author] : [])))
  for (const email of named) {
    const p = reading.people.get(email)!
    if (p.team || !authors.has(email)) continue
    const theirs = [...reading.tickets.values()].some((t) => t.requester === email)
    if (!theirs) {
      reading.problem(
        `${email} wrote replies but isn’t in people.csv: added as a customer. If they worked in support, add them to people.csv with the role team`,
      )
    }
  }
  each('attachments', (get, where) => {
    const path = get('file')
      .replaceAll('\\', '/')
      .replace(/^\.?\//, '')
    const entry = entries.get(folder + path) ?? entries.get(path)
    if (!entry) return reading.problem(`${where}: ${path || 'the file'} isn’t in the ZIP`)
    const comment = get('comment') || null
    const ticket = comment ? null : get('ticket') || null
    // The same file may belong to several comments.
    const key = `${comment ? `c ${comment}` : `t ${ticket}`} ${path}`
    if (key.length > IMPORT_LIMITS.key) return reading.problem(`${where}: the file’s path is too long`)
    const name = get('name') || baseName(path)
    reading.file(
      {
        key,
        ticket,
        comment,
        uploader: person(get('uploader'), where),
        name,
        type: typeOf(name),
        size: entry.size,
        createdAt: timeOf(get('created_at')),
        read: entry.read,
      },
      where,
    )
  })
  return reading.done('csv')
}

function labelsOf(names: string[]) {
  const clean = names.map((n) => oneLine(n).slice(0, 40).trim()).filter(Boolean)
  return [...new Set(clean)].slice(0, IMPORT_LIMITS.labels)
}

const TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  zip: 'application/zip',
  mp4: 'video/mp4',
}
const typeOf = (name: string) =>
  TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'

// --- JSON lines --------------------------------------------------------------------------------------------------------------

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown) => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
const time = (value: unknown) => (typeof value === 'string' ? timeOf(value) : null)

/** Each object of a file with one per line, read in pieces: these files can be longer than a string may be. */
export async function* jsonLines(file: Blob): AsyncGenerator<Json> {
  const decoder = new TextDecoder()
  const reader = file.stream().getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = rest.split('\n')
    rest = done ? '' : lines.pop()!
    for (const line of lines) {
      if (!line.trim()) continue
      const row: unknown = JSON.parse(line)
      if (isObject(row)) yield row
    }
    if (done) return
  }
}

// --- Zendesk --------------------------------------------------------------------------------------------------------------------

type ZendeskKind = 'ticket' | 'user' | 'organization'
const ZENDESK_KINDS: ZendeskKind[] = ['ticket', 'user', 'organization']

/**
 * Zendesk's JSON export: one object per line, either bare or as `{"ticket": {…}}` (its documentation and its files
 * differ), or one array. Tickets carry their comments; people and organizations are exports of their own.
 */
async function* zendeskObjects(entry: ZipEntry): AsyncGenerator<{ kind: ZendeskKind; row: Json }> {
  const file = await entry.read()
  const start = (await file.slice(0, 200).text()).trimStart()
  const whole = async function* () {
    const parsed: unknown = JSON.parse(await file.text())
    const lists = Array.isArray(parsed) ? [parsed] : isObject(parsed) ? Object.values(parsed).filter(Array.isArray) : []
    for (const list of lists) yield* list.filter(isObject)
  }
  const isWhole = start.startsWith('[') || /^\{\s*"(tickets|users|organizations)"\s*:\s*\[/.test(start)
  try {
    for await (const line of isWhole ? whole() : jsonLines(file)) {
      const wrapped = ZENDESK_KINDS.find((kind) => isObject(line[kind]))
      if (wrapped) yield { kind: wrapped, row: line[wrapped] as Json }
      else if ('requester_id' in line || 'subject' in line) yield { kind: 'ticket', row: line }
      else if ('email' in line || 'role' in line) yield { kind: 'user', row: line }
      else if ('domain_names' in line || 'name' in line) yield { kind: 'organization', row: line }
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`${entry.name} isn’t a JSON export from Zendesk`, { cause: error })
    }
    throw error
  }
}

const HIDDEN_START = 'This ticket started with an internal note.'

async function readZendesk(entries: Map<string, ZipEntry>) {
  const reading = new Reading()
  const companies = new Map<string, string>()
  const companyOf = new Map<string, string>()
  let withoutComments = 0
  const unseen = new Map<string, { requester: string; createdAt: number }>()
  for (const entry of entries.values()) {
    if (!/\.(json|ndjson|jsonl)$/i.test(entry.name)) continue
    for await (const { kind, row } of zendeskObjects(entry)) {
      const key = str(row.id)
      if (!key) continue
      if (kind === 'organization') companies.set(key, oneLine(str(row.name)).slice(0, 200))
      else if (kind === 'user') {
        const email = emailOf(str(row.email))
        if (str(row.organization_id)) companyOf.set(key, str(row.organization_id))
        reading.people.set(key, {
          key,
          email,
          name: oneLine(str(row.name)).slice(0, 200) || email?.split('@')[0] || `Zendesk ${key}`,
          team: row.role === 'agent' || row.role === 'admin',
          suspended: row.suspended === true,
          company: null,
          createdAt: time(row.created_at),
        })
      } else if (row.status !== 'deleted' && addZendeskTicket(reading, key, row, unseen)) withoutComments++
    }
  }
  for (const [person, company] of companyOf) {
    const found = reading.people.get(person)
    if (found) found.company = companies.get(company) || null
  }
  // Tickets the requester never saw there: who asked is kept in a note for the team.
  for (const [ticket, { requester, createdAt }] of unseen) {
    const p = reading.people.get(requester)
    const who = p ? [p.name, p.email && `(${p.email})`].filter(Boolean).join(' ') : `Zendesk user ${requester}`
    reading.comments.set(`${ticket} requester`, {
      key: `${ticket} requester`,
      ticket,
      parent: null,
      author: null,
      internal: true,
      body: `In Zendesk this ticket’s requester was ${who}, who never saw it there. It isn’t shown to them here.`,
      createdAt,
    })
  }
  if (reading.tickets.size && !reading.people.size) {
    throw new Error('Choose Zendesk’s export of users together with the one of tickets')
  }
  if (withoutComments) {
    reading.problem(`${withoutComments} tickets come without their comments: Zendesk leaves them out above 1 MB`)
  }
  return reading.done('zendesk')
}

/**
 * Answers whether the comments were left out of the export. A ticket without a public comment was never shown to its
 * requester in Zendesk, so here it has none either (`unseen` keeps who it was).
 */
function addZendeskTicket(
  reading: Reading,
  key: string,
  row: Json,
  unseen: Map<string, { requester: string; createdAt: number }>,
) {
  const where = `Ticket ${key}`
  const createdAt = time(row.created_at)
  if (createdAt === null) {
    reading.problem(`${where}: no date`)
    return false
  }
  const comments = Array.isArray(row.comments) ? row.comments.filter(isObject) : null
  const sorted = (comments ?? []).sort((a, b) => (time(a.created_at) ?? 0) - (time(b.created_at) ?? 0))
  // The first comment is the description. When it's an internal note, the customer must not see it. Without the
  // comments, the description is public only when the requester wrote it and the ticket was public.
  const hidden = sorted.length
    ? sorted[0]!.public !== true
    : row.is_public !== true || !str(row.submitter_id) || str(row.submitter_id) !== str(row.requester_id)
  const seen = comments ? sorted.some((c) => c.public === true) : row.is_public === true
  const requester = str(row.requester_id) || null
  if (!seen && requester) unseen.set(key, { requester, createdAt })
  const replies = hidden ? sorted : sorted.slice(1)
  if (hidden && !sorted.length && str(row.description)) {
    const note = { id: `${key} description`, author_id: row.submitter_id, body: row.description }
    replies.push({ ...note, created_at: row.created_at })
  }
  const description = hidden ? HIDDEN_START : sorted[0] ? zendeskText(sorted[0]) : str(row.description)
  const body = reading.text(description, where)
  reading.tickets.set(key, {
    key,
    title: titleOf(str(row.subject), hidden ? '' : body) || where,
    body,
    status: STATUSES[word(str(row.status))] ?? 'Open',
    urgency: row.priority === 'urgent' ? 'Emergency' : (URGENCIES[word(str(row.priority))] ?? 'Default'),
    requester: seen ? requester : null,
    assignee: str(row.assignee_id) || null,
    labels: [],
    createdAt,
    updatedAt: time(row.updated_at),
  })
  for (const c of replies) {
    const id = str(c.id)
    if (!id) continue
    reading.comments.set(id, {
      key: id,
      ticket: key,
      parent: null,
      author: str(c.author_id) || null,
      // Anything not marked public stays with the team.
      internal: c.public !== true,
      body: reading.text(zendeskText(c), `${where}, comment ${id}`),
      createdAt: time(c.created_at) ?? createdAt,
    })
  }
  return comments === null
}

function zendeskText(comment: Json) {
  const text = str(comment.plain_body) || str(comment.body)
  const files = Array.isArray(comment.attachments) ? comment.attachments.filter(isObject) : []
  // The export has links to files, not the files.
  const links = files.flatMap((f) => {
    const url = str(f.content_url)
    const name = (str(f.file_name) || 'file').replace(/[[\]\\\n]/g, ' ')
    return /^https:\/\/[^\s<>()]+$/.test(url) ? [`[${name}](${url})`] : []
  })
  return [text.replaceAll('&nbsp;', ' ').trim(), links.join('\n')].filter(Boolean).join('\n\n')
}

// --- a Tenzi export ----------------------------------------------------------------------------------------------------------------

async function readTenzi(entries: Map<string, ZipEntry>) {
  const parse = async (name: string) => JSON.parse(await (await entries.get(name)!.read()).text()) as unknown
  const manifest = await parse('manifest.json')
  // The format keeps the project's former name.
  if (!isObject(manifest) || manifest.format !== 'ticketer-workspace-export')
    throw new Error('This isn’t a Tenzi export')
  if (Number(manifest.formatVersion ?? 1) > 1) {
    throw new Error('This export comes from a newer Tenzi. Update this one first.')
  }

  const reading = new Reading()
  const table = async (name: string, add: (row: Json) => void) => {
    const part = new RegExp(`^tables/${name}(?:\\.(\\d+))?\\.ndjson$`)
    const number = (file: string) => Number(part.exec(file)?.[1] ?? 1)
    const files = [...entries.keys()].filter((n) => part.test(n)).sort((a, b) => number(a) - number(b))
    for (const file of files) for await (const row of jsonLines(await entries.get(file)!.read())) add(row)
  }
  const named = async (name: string) => {
    const names = new Map<string, string>()
    await table(name, (row) => names.set(str(row.id), str(row.name)))
    return names
  }
  const companies = await named('companies')
  const labels = await named('labels')
  const contacts = new Map<string, string>()
  await table('email_contacts', (row) => contacts.set(str(row.user_id), str(row.address)))
  await table('users', (row) => {
    const key = str(row.id)
    reading.people.set(key, {
      key,
      email: emailOf(str(row.email) || contacts.get(key)),
      name: (str(row.display_name) || str(row.name) || 'Guest').slice(0, 200),
      team: row.role !== 'external' && row.is_guest !== true,
      suspended: !!row.suspended_at,
      company: oneLine(companies.get(str(row.company_id)) ?? '').slice(0, 200) || null,
      createdAt: time(row.created_at),
    })
  })
  const labelsFor = new Map<string, string[]>()
  await table('ticket_labels', (row) => {
    const key = str(row.ticket_id)
    labelsFor.set(key, [...(labelsFor.get(key) ?? []), labels.get(str(row.label_id)) ?? ''])
  })
  await table('tickets', (row) => {
    const key = str(row.id)
    const where = `Ticket ${key}`
    const body = reading.text(str(row.info), where)
    reading.tickets.set(key, {
      key,
      title: titleOf(str(row.title), body) || where,
      body,
      status: TICKET_STATUSES.find((s) => s === row.status) ?? 'Open',
      urgency: TICKET_URGENCIES.find((u) => u === row.urgency) ?? 'Default',
      requester: str(row.creator_id) || null,
      assignee: str(row.assignee_id) || null,
      labels: labelsOf(labelsFor.get(key) ?? []),
      createdAt: time(row.created_at) ?? 0,
      updatedAt: time(row.updated_at),
    })
  })
  await table('comments', (row) => {
    const key = str(row.id)
    reading.comments.set(key, {
      key,
      ticket: str(row.ticket_id),
      parent: str(row.parent_id) || null,
      author: str(row.author_id) || null,
      internal: row.internal !== false,
      body: reading.text(str(row.body), `Comment ${key}`),
      createdAt: time(row.created_at) ?? 0,
    })
  })
  // Guests who only looked around are left out: just people with an address, and those these tickets need.
  const needed = new Set<string | null>()
  for (const t of reading.tickets.values()) needed.add(t.requester).add(t.assignee)
  for (const c of reading.comments.values()) needed.add(c.author)
  for (const [key, p] of reading.people) if (!p.email && !needed.has(key)) reading.people.delete(key)

  const index = entries.has('files/index.json') ? await parse('files/index.json') : []
  for (const f of (Array.isArray(index) ? index : []).filter(isObject)) {
    const comment = str(f.commentId) || null
    const ticket = comment ? null : str(f.ticketId) || null
    if (f.kind !== 'attachment' || (!ticket && !comment)) continue
    const entry = entries.get(str(f.path))
    const name = str(f.name) || 'file'
    if (!entry) {
      reading.problem(`${name}: it was missing from the export`)
      continue
    }
    reading.file(
      {
        key: str(f.attachmentId),
        ticket,
        comment,
        uploader: null,
        name,
        type: str(f.contentType) || typeOf(name),
        size: entry.size,
        createdAt: null,
        read: entry.read,
      },
      ticket ? `Ticket ${ticket}` : `Comment ${comment}`,
    )
  }
  return reading.done('tenzi')
}
