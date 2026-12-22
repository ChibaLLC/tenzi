// Reports: the counting (shared/utils/reports.ts), what it's counted from (server/utils/report-facts.ts), and what the
// AI's plan and answers are allowed to be.
import { readdirSync, readFileSync } from 'node:fs'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it } from 'vitest'
import * as schema from '../server/db/schema.ts'
import { reportFacts } from '../server/utils/report-facts.ts'
import {
  answerQuestion,
  buildReport,
  lastDays,
  median,
  periodBefore,
  plainAnswer,
  questionProblem,
  reportPeriod,
  spokenMinutes,
  type ReportQuestion,
  type TicketFact,
} from '../shared/utils/reports.ts'

const at = (text: string) => Date.parse(text)
let id = 0
const ticket = (createdAt: string, extra: Partial<TicketFact> = {}): TicketFact => ({
  id: ++id,
  reference: `R${id}`,
  title: `Ticket ${id}`,
  createdAt: at(createdAt),
  resolvedAt: null,
  status: 'Open',
  urgency: 'Default',
  assigneeId: null,
  assignee: null,
  company: null,
  outside: true,
  firstReplyAt: null,
  labels: [],
  slaFirstReply: null,
  slaResolution: null,
  ...extra,
})
const ask = (q: Partial<ReportQuestion>): ReportQuestion => ({
  about: 'tickets',
  measure: 'opened',
  by: null,
  urgency: null,
  label: null,
  assignee: null,
  company: null,
  words: null,
  ...q,
})
const NOW = at('2026-12-22T12:00:00Z')
const december = reportPeriod('2026-12-01', '2026-12-22', 'UTC')

describe('days', () => {
  it('start and end where the reader is', () => {
    // 21:30 UTC on the 21st is already the 22nd in Nairobi.
    const nairobi = lastDays(1, 'Africa/Nairobi', at('2026-12-21T21:30:00Z'))
    expect(nairobi).toMatchObject({ from: '2026-12-22', to: '2026-12-22', start: at('2026-12-21T21:00:00Z') })
    expect(nairobi.end - nairobi.start).toBe(86_400_000)
  })

  it('are 23 hours long when the clocks change', () => {
    const p = reportPeriod('2026-03-29', '2026-03-29', 'Europe/Berlin')
    expect(p.end - p.start).toBe(23 * 3_600_000)
  })

  it('compare with as many right before', () => {
    expect(periodBefore(lastDays(7, 'UTC', NOW))).toMatchObject({ from: '2026-12-09', to: '2026-12-15' })
  })
})

describe('the report', () => {
  it('counts each ticket once, in the period it belongs to', () => {
    const tickets = [
      ticket('2026-12-20T10:00:00Z', {
        resolvedAt: at('2026-12-21T10:00:00Z'),
        status: 'Resolved',
        labels: ['Billing', 'Bug'],
      }),
      ticket('2026-12-10T10:00:00Z', { resolvedAt: at('2026-12-20T10:00:00Z'), status: 'Closed', labels: ['Billing'] }),
      ticket('2026-06-01T10:00:00Z'),
    ]
    const r = buildReport(tickets, [], lastDays(7, 'UTC', NOW))
    expect(r.opened).toEqual({ now: 1, before: 1 })
    expect(r.resolved).toEqual({ now: 2, before: 0 })
    expect(r.open).toEqual({ total: 1, unassigned: 1 })
    expect(r.labels).toEqual([
      { name: 'Billing', now: 1, before: 1 },
      { name: 'Bug', now: 1, before: 0 },
    ])
    expect(r.trend).toHaveLength(7)
    expect(r.trend.reduce((n, d) => n + d.opened, 0)).toBe(1)
    expect(r.trend.reduce((n, d) => n + d.resolved, 0)).toBe(2)
  })

  it('shows weeks for longer periods, and loses nothing at the edges', () => {
    const r = buildReport(
      [ticket('2026-09-24T00:00:00Z'), ticket('2026-12-22T11:00:00Z')],
      [],
      lastDays(90, 'UTC', NOW),
    )
    expect(r.trendBy).toBe('week')
    expect(r.trend[0]).toEqual({ day: '2026-09-24', opened: 1, resolved: 0 })
    expect(r.trend.at(-1)).toEqual({ day: '2026-12-21', opened: 1, resolved: 0 })
  })

  it('takes the middle reply time, and leaves out the team’s own tickets', () => {
    const replied = (minutes: number, outside = true) =>
      ticket('2026-12-20T10:00:00Z', { outside, firstReplyAt: at('2026-12-20T10:00:00Z') + minutes * 60_000 })
    const r = buildReport([replied(10), replied(20), replied(5000), replied(1, false)], [], lastDays(7, 'UTC', NOW))
    expect(r.firstReply).toEqual({ now: 20, before: null })
    expect(median([1, 2, 3, 10])).toBe(2.5)
  })

  it('counts a late SLA target as missed, and one still running not at all', () => {
    const r = buildReport(
      [
        ticket('2026-12-20T10:00:00Z', { slaFirstReply: 'met', slaResolution: 'late' }),
        ticket('2026-12-20T10:00:00Z', { slaFirstReply: 'running' }),
      ],
      [],
      lastDays(7, 'UTC', NOW),
    )
    expect(r.sla).toEqual({ met: 1, total: 2 })
  })

  it('places busy hours in the reader’s time', () => {
    const r = buildReport([ticket('2026-12-21T22:15:00Z')], [], lastDays(7, 'Africa/Nairobi', NOW))
    expect(r.busy[1]![1]).toBe(1) // Tuesday, 01:00
  })
})

describe('a question', () => {
  const tickets = [
    ticket('2026-12-02T10:00:00Z', {
      title: 'Invoice is wrong',
      labels: ['Billing'],
      assignee: 'Jane',
      assigneeId: 'jane',
    }),
    ticket('2026-12-09T10:00:00Z', { title: 'Invoice missing', labels: ['Billing', 'Bug'] }),
    ticket('2026-12-09T11:00:00Z', { title: 'Can’t sign in' }),
  ]
  const answer = (q: Partial<ReportQuestion>) => answerQuestion(tickets, [], ask(q), december, NOW)

  it('filters by name whatever the case, and by words in the title', () => {
    expect(answer({ label: 'billing' }).total).toBe(2)
    expect(answer({ label: 'none' }).total).toBe(1)
    expect(answer({ assignee: 'jane', words: 'INVOICE' }).total).toBe(1)
    expect(answer({ assignee: 'none' }).total).toBe(2)
  })

  it('splits: largest first, and every week even when nothing happened', () => {
    expect(answer({ by: 'label' }).rows).toEqual([
      { name: 'Billing', value: 2, sample: 2 },
      { name: 'Bug', value: 1, sample: 1 },
      { name: 'No label', value: 1, sample: 1 },
    ])
    expect(answer({ by: 'week' }).rows.map((r) => [r.name, r.value])).toEqual([
      ['2026-12-01', 1],
      ['2026-12-07', 2],
      ['2026-12-14', 0],
      ['2026-12-21', 0],
    ])
  })

  it('puts the longest waiting first for open tickets, however old', () => {
    const old = ticket('2025-01-01T10:00:00Z', { title: 'Forgotten' })
    const a = answerQuestion([...tickets, old], [], ask({ measure: 'open', by: 'month' }), december, NOW)
    expect(a.total).toBe(4)
    expect(a.examples[0]!.title).toBe('Forgotten')
    expect(a.rows[0]).toEqual({ name: '2025-01-01', value: 1, sample: 1 })
  })

  it('says why chats can’t answer it', () => {
    expect(questionProblem(ask({ about: 'chats', measure: 'resolution' }))).toMatch(/Chats have only/)
    expect(questionProblem(ask({ about: 'chats', by: 'label' }))).toMatch(/no urgency/)
    expect(questionProblem(ask({ about: 'chats', measure: 'first_reply', by: 'hour' }))).toBeNull()
  })

  it('speaks of time as people do', () => {
    expect([0, 12, 60, 200, 700, 1440, 4000].map(spokenMinutes)).toEqual([
      'under a minute',
      '12 min',
      '1 h',
      '3 h 20 min',
      '12 h',
      '1 day',
      '2.8 days',
    ])
  })
})

describe('an answer from AI', () => {
  it('has no pictures or links, which could carry it to someone else’s server', () => {
    const text =
      'See **Billing** ![x](https://evil.example/?q=1) ![y][z] [this](https://evil.example) https://evil.example/a.\n\n[z]: https://evil.example/b.png'
    expect(plainAnswer(text)).not.toMatch(/evil|!\[/)
    expect(plainAnswer(text)).toMatch(/^See \*\*Billing\*\* this/)
  })
})

describe('the facts', () => {
  async function database() {
    const client = createClient({ url: ':memory:' })
    const dir = new URL('../server/db/migrations/sqlite/', import.meta.url)
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort())
      for (const statement of readFileSync(new URL(file, dir), 'utf8').split('--> statement-breakpoint'))
        if (statement.trim()) await client.execute(statement)
    return drizzle(client)
  }

  it('time the team’s first public answer: not notes, the customer, or automations', async () => {
    const db = await database()
    await db.insert(schema.users).values([
      { id: 'jane', name: 'jane_m', displayName: 'Jane', role: 'member', isGuest: false },
      { id: 'bot', name: 'Automations', role: 'member', isGuest: false, botAppId: 'automations' },
      { id: 'cust', name: 'Priya', role: 'external', isGuest: false },
    ])
    const opened = at('2026-12-20T10:00:00Z')
    const later = (minutes: number) => new Date(opened + minutes * 60_000)
    await db.insert(schema.tickets).values([
      { id: 1, reference: 'A', info: 'First line\nmore', creatorId: 'cust', assigneeId: 'jane', createdAt: later(0) },
      {
        id: 2,
        reference: 'B',
        title: 'Long done',
        info: 'x',
        creatorId: 'jane',
        status: 'Closed',
        createdAt: new Date(0),
        resolvedAt: new Date(1),
      },
    ])
    await db.insert(schema.comments).values([
      { ticketId: 1, authorId: 'bot', body: 'We got it', createdAt: later(1) },
      { ticketId: 1, authorId: 'cust', body: 'Hello?', createdAt: later(5) },
      { ticketId: 1, authorId: 'jane', body: 'note', internal: true, createdAt: later(10) },
      { ticketId: 1, authorId: 'jane', body: 'Hi', createdAt: later(30) },
    ])
    await db.insert(schema.labels).values({ id: 1, name: 'Bug' })
    await db.insert(schema.ticketLabels).values({ ticketId: 1, labelId: 1 })
    await db.insert(schema.conversations).values({ id: 1, customerId: 'cust', createdAt: later(0) })
    await db
      .insert(schema.conversationMessages)
      .values({ conversationId: 1, authorId: 'jane', body: 'Hi', createdAt: later(2) })

    const { tickets, chats, partial } = await reportFacts(db, lastDays(7, 'UTC', NOW), NOW)
    expect(partial).toBe(false)
    expect(tickets).toEqual([
      expect.objectContaining({
        id: 1,
        title: 'First line',
        assignee: 'Jane',
        outside: true,
        labels: ['Bug'],
        firstReplyAt: later(30).getTime(),
      }),
    ])
    expect(chats).toEqual([expect.objectContaining({ id: 1, firstReplyAt: later(2).getTime() })])
  })
})
