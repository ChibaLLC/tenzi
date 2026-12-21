import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { parseCsv } from '../app/utils/import/csv'
import { jsonLines, readImport, timeOf } from '../app/utils/import/read'
import { isZip, readZip } from '../app/utils/import/zip'
import { centralDirectory, concatBytes, entryBytes, type ZipRecord } from '../server/utils/export/zip'

const bytes = (text: string) => new TextEncoder().encode(text)
/** Written by the exporter's own ZIP writer. */
async function zip(files: Record<string, string | Uint8Array>, name = 'import.zip', forceZip64 = false) {
  const parts: Uint8Array[] = []
  const records: ZipRecord[] = []
  let offset = 0
  for (const [path, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? bytes(content) : content
    const entry = await entryBytes(path, data, { offset, date: new Date(0), compress: true })
    parts.push(entry.bytes)
    records.push(entry.record)
    offset += entry.bytes.length
  }
  parts.push(centralDirectory(records, offset, { forceZip64 }))
  return new File([concatBytes(parts) as BlobPart], name)
}
const file = (name: string, text: string) => new File([text], name)

describe('zip', () => {
  it('reads stored, compressed and large-format archives', async () => {
    const long = 'Hello '.repeat(5000)
    for (const large of [false, true]) {
      const archive = await zip({ 'a.txt': 'x', 'über/b.txt': long }, 'a.zip', large)
      expect(await isZip(archive)).toBe(true)
      const entries = await readZip(archive)
      expect([...entries.keys()]).toEqual(['a.txt', 'über/b.txt'])
      expect(entries.get('über/b.txt')!.size).toBe(long.length)
      expect(await (await entries.get('über/b.txt')!.read()).text()).toBe(long)
    }
  })
  it('refuses a damaged one', async () => {
    const archive = await zip({ 'a.txt': 'Hello '.repeat(100) })
    await expect(readZip(archive.slice(0, archive.size - 30))).rejects.toThrow('damaged')
    await expect(readZip(archive.slice(20))).rejects.toThrow('damaged')
    expect(await isZip(file('a.csv', 'id,title,created_at\n1,a,b'))).toBe(false)
  })
})

describe('csv', () => {
  it('reads what spreadsheets write', () => {
    const { columns, rows } = parseCsv(
      '\uFEFFID,"Created at",Body\r\n1,2026-01-01,"Two\r\nlines, ""quoted"""\r\n\r\n2,,\r\n',
    )
    expect(columns).toEqual(['id', 'created_at', 'body'])
    expect(rows).toEqual([
      { line: 2, values: { id: '1', created_at: '2026-01-01', body: 'Two\r\nlines, "quoted"' } },
      { line: 5, values: { id: '2', created_at: '', body: '' } },
    ])
  })
  it('takes semicolons and tabs, and a last line without an end', () => {
    expect(parseCsv('id;title\n1;"a;b"').rows[0]!.values).toEqual({ id: '1', title: 'a;b' })
    expect(parseCsv('id\ttitle\n1\ta,b').rows[0]!.values).toEqual({ id: '1', title: 'a,b' })
    expect(parseCsv('').rows).toEqual([])
  })
  it('names the line of a quote that never ends', () => {
    expect(() => parseCsv('id\n1\n"a')).toThrow('line 3')
  })
  it('stays fast on large files', () => {
    const text = `id,body\n${'1,"some ""text"" here"\n'.repeat(100_000)}`
    const started = performance.now()
    expect(parseCsv(text).rows).toHaveLength(100_000)
    expect(performance.now() - started).toBeLessThan(5000)
  })
})

describe('dates', () => {
  it('are ISO 8601, in UTC without a zone', () => {
    expect(timeOf('2026-01-31T09:30:00Z')).toBe(Date.UTC(2026, 0, 31, 9, 30))
    expect(timeOf('2026-01-31 09:30')).toBe(Date.UTC(2026, 0, 31, 9, 30))
    expect(timeOf('2026-01-31 12:30:00 +0300')).toBe(Date.UTC(2026, 0, 31, 9, 30))
    expect(timeOf('2026-01-31')).toBe(Date.UTC(2026, 0, 31))
    for (const wrong of ['', '05/01/2026', '2026-13-01', 'yesterday']) expect(timeOf(wrong)).toBeNull()
  })
})

const CSV = {
  'export/people.csv':
    'id,name,email,role,company\n7,Jane Doe,Jane@Example.com,customer,Acme\n8,Ada,ada@example.com,agent,',
  'export/tickets.csv': [
    'id,title,description,status,urgency,requester,assignee,labels,created_at',
    '1,Printer,It smokes,solved,high,7,ada@example.com,"Hardware; Office",2026-01-02',
    '2,Scanner,,odd,,new@example.com,,,2026-01-01',
    '2,Twice,,,,,,,2026-01-01',
    '3,No date,,,,,,,05/01/2026',
  ].join('\n'),
  'export/comments.csv': [
    'id,ticket,author,internal,body,created_at',
    'c2,1,8,yes,Old one,2026-01-04',
    'c1,1,8,,On it,2026-01-03',
    'c3,1,8,perhaps,Hm,2026-01-05',
    'c4,99,8,,Lost,2026-01-05',
  ].join('\n'),
  'export/attachments.csv': 'file,ticket,comment\nfiles/a.txt,1,\nfiles/a.txt,,c1\nfiles/gone.txt,1,',
  'export/files/a.txt': 'Hello',
}

describe('CSV files', () => {
  it('become people, tickets, comments and files', async () => {
    const data = await readImport([await zip(CSV)])
    expect(data.format).toBe('csv')
    expect(data.people.map((p) => [p.email, p.name, p.team, p.company])).toEqual([
      ['jane@example.com', 'Jane Doe', false, 'Acme'],
      ['ada@example.com', 'Ada', true, null],
      ['new@example.com', 'new', false, null],
    ])
    expect(data.tickets.map((t) => [t.key, t.status, t.urgency, t.requester, t.assignee, t.labels])).toEqual([
      ['2', 'Open', 'Default', 'new@example.com', null, []],
      ['1', 'Resolved', 'Urgent', 'jane@example.com', 'ada@example.com', ['Hardware', 'Office']],
    ])
    // In order of time; anything unclear stays internal.
    expect(data.comments.map((c) => [c.key, c.internal, c.author])).toEqual([
      ['c1', false, 'ada@example.com'],
      ['c2', true, 'ada@example.com'],
      ['c3', true, 'ada@example.com'],
    ])
    expect(data.files.map((f) => [f.key, f.ticket, f.comment, f.type])).toEqual([
      ['t 1 files/a.txt', '1', null, 'text/plain'],
      ['c c1 files/a.txt', null, 'c1', 'text/plain'],
    ])
    expect(await (await data.files[0]!.read()).text()).toBe('Hello')
    expect(data.problems).toEqual([
      'tickets.csv, line 3: status odd becomes Open',
      'tickets.csv, line 4: ID 2 is there twice',
      'tickets.csv, line 5: write the date as 2026-01-31T09:30:00Z',
      'comments.csv, line 4: internal perhaps becomes yes',
      'attachments.csv, line 4: files/gone.txt isn’t in the ZIP',
      'Comment c4: there is no ticket 99',
    ])
  })
  it('can be chosen without a ZIP, and say what is wrong with them', async () => {
    expect((await readImport([file('tickets.csv', 'id,title,created_at\n1,A,2026-01-01')])).tickets).toHaveLength(1)
    await expect(readImport([file('tickets.csv', 'id,created_at\n1,2026-01-01')])).rejects.toThrow(
      'tickets.csv has no column title',
    )
    await expect(readImport([file('data.csv', 'id\n1')])).rejects.toThrow('Name the CSV files')
    await expect(readImport([file('tickets.csv', 'id,title,created_at')])).rejects.toThrow('nothing to import')
    await expect(readImport([file('photo.png', 'x')])).rejects.toThrow('Choose CSV files')
  })
  it('only let through addresses the server takes', async () => {
    const odd = [
      'a@b.co',
      "o'neil@example.com",
      'a.@example.com',
      '.a@example.com',
      'a..b@example.com',
      'a@-b.com',
      'ü@example.com',
      'a+b@sub.example.com',
    ]
    const data = await readImport([file('people.csv', `email\n${odd.join('\n')}`)])
    for (const p of data.people) expect(z.email().safeParse(p.email).success, p.email!).toBe(true)
    expect(data.people.map((p) => p.email)).toContain('a+b@sub.example.com')
  })
})

describe('Zendesk', () => {
  const users = [
    {
      id: 10,
      name: 'Jane',
      email: 'jane@example.com',
      role: 'end-user',
      organization_id: 5,
      created_at: '2025-01-01T00:00:00Z',
    },
    { id: 11, name: 'Ada', email: 'ada@example.com', role: 'agent' },
  ]
  const tickets = [
    {
      id: 1,
      subject: 'Printer',
      description: 'It smokes',
      status: 'hold',
      priority: 'urgent',
      requester_id: 10,
      assignee_id: 11,
      created_at: '2026-01-01T10:00:00Z',
      comments: [
        {
          id: 101,
          author_id: 10,
          public: true,
          plain_body: 'It smokes',
          created_at: '2026-01-01T10:00:00Z',
          attachments: [{ file_name: 'a]b.png', content_url: 'https://x.zendesk.com/a?name=a.png' }],
        },
        { id: 102, author_id: 11, public: false, body: 'Third time', created_at: '2026-01-01T11:00:00Z' },
        { id: 103, author_id: 11, public: true, body: 'On it', created_at: '2026-01-01T12:00:00Z' },
      ],
    },
    // Opened by an agent with an internal note: the description is a secret.
    {
      id: 2,
      subject: '',
      description: 'Secret',
      status: 'open',
      requester_id: 10,
      created_at: '2026-01-02T10:00:00Z',
      comments: [{ id: 201, author_id: 11, public: false, body: 'Secret', created_at: '2026-01-02T10:00:00Z' }],
    },
    { id: 3, subject: 'Gone', status: 'deleted', created_at: '2026-01-02T10:00:00Z' },
    {
      id: 4,
      subject: 'Huge',
      description: 'Also secret',
      is_public: false,
      submitter_id: 11,
      status: 'open',
      requester_id: 10,
      created_at: '2026-01-03T10:00:00Z',
    },
  ]
  const lines = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n')

  it('reads both shapes of lines, and one list', async () => {
    const bare = [
      file('tickets.json', lines(tickets)),
      file('users.json', lines(users)),
      file('organizations.json', lines([{ id: 5, name: 'Acme', domain_names: [] }])),
    ]
    const wrapped = [
      file('t.json', lines(tickets.map((ticket) => ({ ticket })))),
      file('u.json', lines(users.map((user) => ({ user })))),
      file('o.json', lines([{ organization: { id: 5, name: 'Acme' } }])),
    ]
    const lists = [
      file('t.json', JSON.stringify({ tickets })),
      file('u.json', JSON.stringify(users)),
      file('o.json', JSON.stringify([{ id: 5, name: 'Acme' }])),
    ]
    const all = await Promise.all([bare, wrapped, lists].map((files) => readImport(files)))
    for (const data of all) expect(data).toEqual(all[0])
    const [data] = all
    expect(data!.people.map((p) => [p.key, p.team, p.company])).toEqual([
      ['10', false, 'Acme'],
      ['11', true, null],
    ])
    expect(data!.tickets.map((t) => [t.key, t.title, t.status, t.urgency])).toEqual([
      ['1', 'Printer', 'Pending', 'Emergency'],
      ['2', 'Ticket 2', 'Open', 'Default'],
      ['4', 'Huge', 'Open', 'Default'],
    ])
    expect(data!.tickets[0]!.body).toBe('It smokes\n\n[a b.png](https://x.zendesk.com/a?name=a.png)')
    expect(data!.comments.map((c) => [c.key, c.internal])).toEqual([
      ['102', true],
      ['103', false],
      ['201', true],
      ['4 description', true],
    ])
    expect(data!.problems).toEqual(['1 tickets come without their comments: Zendesk leaves them out above 1 MB'])
  })
  it('never puts an internal first note where the customer reads', async () => {
    const data = await readImport([file('t.json', lines(tickets)), file('u.json', lines(users))])
    expect(JSON.stringify([data.tickets, data.comments.filter((c) => !c.internal)])).not.toMatch(/secret/i)
  })
  it('asks for the users, and refuses other JSON', async () => {
    await expect(readImport([file('t.json', lines(tickets))])).rejects.toThrow('export of users')
    await expect(readImport([file('t.json', '{\n"a": 1}')])).rejects.toThrow('isn’t a JSON export')
  })
  it('reads lines cut in the middle of a letter', async () => {
    const text = lines([
      { id: 1, name: 'Zoë' },
      { id: 2, name: '日本' },
    ])
    const raw = bytes(text)
    const pieces = {
      stream: () =>
        new ReadableStream({ start: (c) => (raw.forEach((b) => c.enqueue(new Uint8Array([b]))), c.close()) }),
    }
    const rows = []
    for await (const row of jsonLines(pieces as unknown as Blob)) rows.push(row.name)
    expect(rows).toEqual(['Zoë', '日本'])
  })
})

describe('a Tenzi export', () => {
  const rows = (...list: object[]) => list.map((r) => JSON.stringify(r)).join('\n')
  const at = '2026-01-01T00:00:00.000Z'
  const EXPORT = {
    'manifest.json': JSON.stringify({ format: 'ticketer-workspace-export', formatVersion: 1 }),
    'tables/users.ndjson': rows(
      {
        id: 'u1',
        email: 'jane@example.com',
        name: 'jane',
        display_name: 'Jane',
        role: 'external',
        is_guest: false,
        created_at: at,
      },
      { id: 'u2', email: 'ada@example.com', name: 'ada', role: 'admin', is_guest: false, created_at: at },
      { id: 'u3', email: null, name: null, role: 'external', is_guest: true, created_at: at },
      { id: 'u4', email: null, name: null, role: 'external', is_guest: true, created_at: at },
    ),
    'tables/email_contacts.ndjson': rows({ address: 'max@example.com', user_id: 'u3' }),
    'tables/labels.ndjson': rows({ id: 3, name: 'Billing' }),
    'tables/ticket_labels.ndjson': rows({ ticket_id: 1, label_id: 3 }),
    'tables/tickets.ndjson': rows({
      id: 1,
      title: null,
      info: 'First line\nSecond',
      status: 'Closed',
      urgency: 'Urgent',
      creator_id: 'u1',
      assignee_id: 'u2',
      created_at: at,
    }),
    'tables/tickets.2.ndjson': rows({
      id: 2,
      title: 'Two',
      info: 'x',
      status: 'Open',
      urgency: 'Default',
      creator_id: 'u3',
      created_at: at,
    }),
    'tables/comments.ndjson': rows(
      { id: 1, ticket_id: 1, parent_id: null, author_id: 'u2', body: 'Note', internal: true, created_at: at },
      { id: 2, ticket_id: 1, parent_id: 1, author_id: 'u2', body: 'Reply', internal: false, created_at: at },
    ),
    'files/index.json': JSON.stringify([
      {
        path: 'files/tickets/a.txt',
        kind: 'attachment',
        name: 'a.txt',
        contentType: 'text/plain',
        attachmentId: 9,
        ticketId: 1,
      },
      { path: null, missing: true, kind: 'attachment', name: 'b.txt', attachmentId: 10, commentId: 1 },
      { path: 'files/avatars/x.png', kind: 'avatar', name: 'x.png', userId: 'u1' },
    ]),
    'files/tickets/a.txt': 'Hello',
  }
  it('brings people, tickets, comments and their files', async () => {
    const data = await readImport([await zip(EXPORT, 'tenzi.zip', true)])
    expect(data.format).toBe('tenzi')
    // The guest nobody needs is left out; the other one has the address they wrote from.
    expect(data.people.map((p) => [p.name, p.email, p.team])).toEqual([
      ['Jane', 'jane@example.com', false],
      ['ada', 'ada@example.com', true],
      ['Guest', 'max@example.com', false],
    ])
    expect(data.tickets.map((t) => [t.title, t.status, t.labels])).toEqual([
      ['First line', 'Closed', ['Billing']],
      ['Two', 'Open', []],
    ])
    expect(data.comments.map((c) => [c.internal, c.parent])).toEqual([
      [true, null],
      [false, '1'],
    ])
    expect(data.files.map((f) => [f.key, f.ticket])).toEqual([['9', '1']])
    expect(data.problems).toEqual(['b.txt: it was missing from the export'])
  })
  it('refuses other archives and newer ones', async () => {
    await expect(readImport([await zip({ ...EXPORT, 'manifest.json': '{"format":"other"}' })])).rejects.toThrow(
      'isn’t a Tenzi export',
    )
    const newer = JSON.stringify({ format: 'ticketer-workspace-export', formatVersion: 2 })
    await expect(readImport([await zip({ ...EXPORT, 'manifest.json': newer })])).rejects.toThrow('newer Tenzi')
  })
})
