import { momentOf, wallClock, type SlaState } from './sla'
import type { TicketStatus, TicketUrgency } from '../types'

/**
 * Reports: what happened to tickets and support chats over some days. Pure: the server reads the facts
 * (server/utils/report-facts.ts), and everything a person, the API or the AI sees is counted here, so the page, the
 * chat and connected assistants can never disagree.
 */

export const REPORT_DAYS = [7, 30, 90] as const
/** The longest period a question may be about. */
export const REPORT_MAX_DAYS = 366
const DAY = 86_400_000
const MINUTE = 60_000

export interface TicketFact {
  id: number
  reference: string
  title: string
  createdAt: number
  resolvedAt: number | null
  status: TicketStatus
  urgency: TicketUrgency
  assigneeId: string | null
  assignee: string | null
  company: string | null
  /** Opened by someone outside the team: only these have a reply time. */
  outside: boolean
  /** The team's first public answer; automatic ones don't count. */
  firstReplyAt: number | null
  labels: string[]
  slaFirstReply: SlaState | null
  slaResolution: SlaState | null
}

export interface ChatFact {
  id: number
  title: string
  createdAt: number
  open: boolean
  assigneeId: string | null
  assignee: string | null
  company: string | null
  firstReplyAt: number | null
}

/** Whole days in a time zone, both included, and the moments they start and end. */
export interface ReportPeriod {
  /** YYYY-MM-DD */
  from: string
  to: string
  timeZone: string
  start: number
  end: number
}

export const dayOf = (at: number, timeZone: string) => new Date(wallClock(at, timeZone)).toISOString().slice(0, 10)
export const shiftDay = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10)

export function reportPeriod(from: string, to: string, timeZone: string): ReportPeriod {
  return {
    from,
    to,
    timeZone,
    start: momentOf(Date.parse(from), timeZone),
    end: momentOf(Date.parse(shiftDay(to, 1)), timeZone),
  }
}

/** The last `days` days, today included. */
export function lastDays(days: number, timeZone: string, now: number) {
  const today = dayOf(now, timeZone)
  return reportPeriod(shiftDay(today, 1 - days), today, timeZone)
}

export const periodDays = (p: Pick<ReportPeriod, 'from' | 'to'>) =>
  Math.round((Date.parse(p.to) - Date.parse(p.from)) / DAY) + 1

/** As many days, right before. */
export function periodBefore(p: ReportPeriod) {
  return reportPeriod(shiftDay(p.from, -periodDays(p)), shiftDay(p.from, -1), p.timeZone)
}

const within = (at: number | null, p: ReportPeriod): at is number => at !== null && at >= p.start && at < p.end
const isOpen = (t: TicketFact) => t.status === 'Open' || t.status === 'Pending'

/** The middle value, so one forgotten ticket doesn't move it. */
export function median(values: number[]) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

const minutesBetween = (from: number, to: number) => Math.max(0, (to - from) / MINUTE)
const kept = (state: SlaState | null) =>
  state === 'met' ? true : state === 'missed' || state === 'late' ? false : null

// --- the page ----------------------------------------------------------------------------------------------------------

export interface Compared {
  now: number | null
  before: number | null
}
export interface ReportDTO {
  from: string
  to: string
  timeZone: string
  days: number
  opened: Compared
  resolved: Compared
  /** Minutes, the median. */
  firstReply: Compared
  resolution: Compared
  /** Null without SLA timers in this period. */
  sla: { met: number; total: number } | null
  open: { total: number; unassigned: number }
  /** By day, or by week for longer periods; `day` is the first. */
  trend: { day: string; opened: number; resolved: number }[]
  trendBy: 'day' | 'week'
  labels: { name: string; now: number; before: number }[]
  people: { id: string; name: string; resolved: number; open: number; firstReply: number | null }[]
  /** Tickets and chats started, Monday first, by hour. */
  busy: number[][]
  chats: { started: Compared; firstReply: Compared }
  /** The workspace has more than one report can read: the oldest are left out. */
  partial: boolean
}

const WEEKLY_FROM = 32

export function buildReport(
  tickets: TicketFact[],
  chats: ChatFact[],
  period: ReportPeriod,
  partial = false,
): ReportDTO {
  const before = periodBefore(period)
  const compare = (count: (p: ReportPeriod) => number | null): Compared => ({
    now: count(period),
    before: count(before),
  })
  const opened = tickets.filter((t) => within(t.createdAt, period))
  const resolved = tickets.filter((t) => within(t.resolvedAt, period))
  const open = tickets.filter(isOpen)

  const byWeek = periodDays(period) >= WEEKLY_FROM
  const trend = buckets(period, byWeek ? 'week' : 'day').map((day) => ({ day, opened: 0, resolved: 0 }))
  const place = new Map(trend.map((row) => [row.day, row]))
  const bucket = (at: number) => place.get(bucketOf(at, byWeek ? 'week' : 'day', period))
  for (const t of opened) bucket(t.createdAt)!.opened++
  for (const t of resolved) bucket(t.resolvedAt!)!.resolved++

  const labels = new Map<string, { name: string; now: number; before: number }>()
  for (const t of tickets) {
    const when = within(t.createdAt, period) ? 'now' : within(t.createdAt, before) ? 'before' : null
    if (!when) continue
    for (const name of t.labels) {
      const row = labels.get(name) ?? { name, now: 0, before: 0 }
      row[when]++
      labels.set(name, row)
    }
  }

  const people = new Map<string, ReportDTO['people'][number]>()
  const person = (t: TicketFact) => {
    if (!t.assigneeId) return null
    const row = people.get(t.assigneeId) ?? {
      id: t.assigneeId,
      name: t.assignee ?? 'Someone',
      resolved: 0,
      open: 0,
      firstReply: null,
    }
    people.set(t.assigneeId, row)
    return row
  }
  for (const t of resolved) {
    const row = person(t)
    if (row) row.resolved++
  }
  for (const t of open) {
    const row = person(t)
    if (row) row.open++
  }
  for (const row of people.values()) row.firstReply = replyMedian(opened.filter((t) => t.assigneeId === row.id))

  const busy = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
  const started = chats.filter((c) => within(c.createdAt, period))
  for (const { createdAt } of [...opened.filter((t) => t.outside), ...started]) {
    const local = new Date(wallClock(createdAt, period.timeZone))
    busy[(local.getUTCDay() + 6) % 7]![local.getUTCHours()]!++
  }

  const promises = opened.flatMap((t) => [kept(t.slaFirstReply), kept(t.slaResolution)]).filter((v) => v !== null)
  return {
    from: period.from,
    to: period.to,
    timeZone: period.timeZone,
    days: periodDays(period),
    opened: compare((p) => tickets.filter((t) => within(t.createdAt, p)).length),
    resolved: compare((p) => tickets.filter((t) => within(t.resolvedAt, p)).length),
    firstReply: compare((p) => replyMedian(tickets.filter((t) => within(t.createdAt, p)))),
    resolution: compare((p) => resolutionMedian(tickets.filter((t) => within(t.resolvedAt, p)))),
    sla: promises.length ? { met: promises.filter(Boolean).length, total: promises.length } : null,
    open: { total: open.length, unassigned: open.filter((t) => !t.assigneeId).length },
    trend,
    trendBy: byWeek ? 'week' : 'day',
    labels: [...labels.values()]
      .filter((l) => l.now)
      .sort((a, b) => b.now - a.now || a.name.localeCompare(b.name))
      .slice(0, 8),
    people: [...people.values()].sort(
      (a, b) => b.resolved - a.resolved || b.open - a.open || a.name.localeCompare(b.name),
    ),
    busy,
    chats: {
      started: compare((p) => chats.filter((c) => within(c.createdAt, p)).length),
      firstReply: compare((p) => replyMedian(chats.filter((c) => within(c.createdAt, p)))),
    },
    partial,
  }
}

function replyMedian(rows: { createdAt: number; firstReplyAt: number | null; outside?: boolean }[]) {
  const times = rows.flatMap((r) =>
    r.firstReplyAt === null || r.outside === false ? [] : [minutesBetween(r.createdAt, r.firstReplyAt)],
  )
  const value = median(times)
  return value === null ? null : Math.round(value)
}
function resolutionMedian(rows: TicketFact[]) {
  const value = median(rows.flatMap((r) => (r.resolvedAt === null ? [] : [minutesBetween(r.createdAt, r.resolvedAt)])))
  return value === null ? null : Math.round(value)
}

type TimeUnit = 'day' | 'week' | 'month'
function startOf(day: string, unit: TimeUnit) {
  if (unit === 'month') return `${day.slice(0, 7)}-01`
  return unit === 'week' ? shiftDay(day, -((new Date(day).getUTCDay() + 6) % 7)) : day
}
/** The first bucket carries the period's first day, so nobody reads a part of a week as a whole one. */
function bucketOf(at: number, unit: TimeUnit, p: ReportPeriod) {
  const start = startOf(dayOf(at, p.timeZone), unit)
  return start < p.from ? p.from : start
}
function buckets(p: ReportPeriod, unit: TimeUnit) {
  const days = Array.from({ length: periodDays(p) }, (_, i) => startOf(shiftDay(p.from, i), unit))
  return [...new Set(days.map((day) => (day < p.from ? p.from : day)))]
}

// --- one question --------------------------------------------------------------------------------------------------------

export const REPORT_MEASURES = ['opened', 'resolved', 'open', 'first_reply', 'resolution', 'sla_met'] as const
export type ReportMeasure = (typeof REPORT_MEASURES)[number]
export const REPORT_GROUPS = [
  'day',
  'week',
  'month',
  'weekday',
  'hour',
  'urgency',
  'status',
  'label',
  'assignee',
  'company',
] as const
export type ReportGroup = (typeof REPORT_GROUPS)[number]

export interface ReportQuestion {
  about: 'tickets' | 'chats'
  measure: ReportMeasure
  by: ReportGroup | null
  urgency: TicketUrgency | null
  /** Names, matched whatever the case. `none` finds tickets without one. */
  label: string | null
  assignee: string | null
  company: string | null
  /** Words in the title, all of them. */
  words: string | null
}

export interface ReportAnswer {
  title: string
  about: ReportQuestion['about']
  measure: ReportMeasure
  from: string
  to: string
  unit: 'count' | 'minutes' | 'percent'
  /** Everything together. Null when there is nothing to measure. */
  total: number | null
  /** How many tickets or chats it's worked out from. */
  sample: number
  by: ReportGroup | null
  rows: { name: string; value: number | null; sample: number }[]
  /** Some of them: the slowest for times, the longest waiting for open ones, else the newest. */
  examples: { id: number; about: 'tickets' | 'chats'; reference: string | null; title: string; value: number | null }[]
}

const MEASURE_TITLES: Record<ReportMeasure, string> = {
  opened: 'opened',
  resolved: 'resolved',
  open: 'open now',
  first_reply: 'time to first reply',
  resolution: 'time to resolve',
  sla_met: 'SLA targets met',
}
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const URGENCY_NAMES: Record<TicketUrgency, string> = { Default: 'Normal', Urgent: 'Urgent', Emergency: 'Emergency' }
const MAX_ROWS = 40
const MAX_DAY_ROWS = 92
const MAX_EXAMPLES = 8

/** Why a question can't be answered, or null. */
export function questionProblem(q: ReportQuestion) {
  if (q.about === 'tickets') return null
  if (!['opened', 'open', 'first_reply'].includes(q.measure)) return 'Chats have only opened, open and first_reply'
  if (q.urgency || q.label || q.by === 'urgency' || q.by === 'status' || q.by === 'label')
    return 'Chats have no urgency, status or labels'
  return null
}

/** A ticket or chat that counts, when it did, and its minutes or whether it kept its promise. */
interface Measured {
  fact: TicketFact | ChatFact
  at: number
  value: number
}

function measureChat(c: ChatFact, measure: ReportMeasure, period: ReportPeriod, now: number): Measured[] {
  const row = (value: number) => [{ fact: c, at: c.createdAt, value }]
  if (measure === 'open') return c.open ? row(minutesBetween(c.createdAt, now)) : []
  if (!within(c.createdAt, period)) return []
  if (measure !== 'first_reply') return row(0)
  return c.firstReplyAt === null ? [] : row(minutesBetween(c.createdAt, c.firstReplyAt))
}

function measureTicket(t: TicketFact, measure: ReportMeasure, period: ReportPeriod, now: number): Measured[] {
  const row = (at: number, value: number) => [{ fact: t, at, value }]
  if (measure === 'open') return isOpen(t) ? row(t.createdAt, minutesBetween(t.createdAt, now)) : []
  if (measure === 'resolved' || measure === 'resolution') {
    if (!within(t.resolvedAt, period)) return []
    return row(t.resolvedAt, measure === 'resolution' ? minutesBetween(t.createdAt, t.resolvedAt) : 0)
  }
  if (!within(t.createdAt, period)) return []
  if (measure === 'opened') return row(t.createdAt, 0)
  if (measure === 'first_reply') {
    return t.outside && t.firstReplyAt !== null ? row(t.createdAt, minutesBetween(t.createdAt, t.firstReplyAt)) : []
  }
  return [kept(t.slaFirstReply), kept(t.slaResolution)].flatMap((ok) =>
    ok === null ? [] : row(t.createdAt, ok ? 1 : 0),
  )
}

export function answerQuestion(
  tickets: TicketFact[],
  chats: ChatFact[],
  asked: ReportQuestion,
  period: ReportPeriod,
  now: number,
): ReportAnswer {
  // More than a quarter by day is too fine to read, and by week nothing has to be left out.
  const q: ReportQuestion = asked.by === 'day' && periodDays(period) > MAX_DAY_ROWS ? { ...asked, by: 'week' } : asked
  const same = (value: string | null, wanted: string | null) =>
    !wanted || (wanted.toLowerCase() === 'none' ? !value : value?.toLowerCase() === wanted.toLowerCase())
  const words = (q.words ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const base = (r: TicketFact | ChatFact) =>
    same(r.assignee, q.assignee) && same(r.company, q.company) && words.every((w) => r.title.toLowerCase().includes(w))

  const labelled = (t: TicketFact) =>
    !q.label || (q.label.toLowerCase() === 'none' ? !t.labels.length : t.labels.some((l) => same(l, q.label)))
  const rows: Measured[] =
    q.about === 'chats'
      ? chats.filter(base).flatMap((c) => measureChat(c, q.measure, period, now))
      : tickets
          .filter((t) => base(t) && (!q.urgency || t.urgency === q.urgency) && labelled(t))
          .flatMap((t) => measureTicket(t, q.measure, period, now))

  const unit =
    q.measure === 'sla_met'
      ? 'percent'
      : q.measure === 'first_reply' || q.measure === 'resolution'
        ? 'minutes'
        : 'count'
  const measure = (part: Measured[]) => {
    if (unit === 'count') return part.length
    if (!part.length) return null
    if (unit === 'percent') return Math.round((part.filter((r) => r.value).length / part.length) * 100)
    return Math.round(median(part.map((r) => r.value))!)
  }

  const inTime = q.by === 'day' || q.by === 'week' || q.by === 'month'
  const groups = new Map<string, Measured[]>()
  // Every day, weekday or hour has a row, quiet ones too. What's open now can be older than the period.
  if (inTime && q.measure !== 'open') for (const day of buckets(period, q.by as TimeUnit)) groups.set(day, [])
  if (q.by === 'weekday') for (const day of WEEKDAYS) groups.set(day, [])
  if (q.by === 'hour') for (let h = 0; h < 24; h++) groups.set(hourName(h), [])
  for (const row of q.by ? rows : []) {
    for (const name of namesOf(row, q.by!, period, q.measure === 'open'))
      groups.set(name, [...(groups.get(name) ?? []), row])
  }
  const table = [...groups].map(([name, part]) => ({ name, value: measure(part), sample: part.length }))
  const ordered = inTime || q.by === 'weekday' || q.by === 'hour'
  if (inTime) table.sort((a, b) => a.name.localeCompare(b.name))
  else if (!ordered) table.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.name.localeCompare(b.name))

  const examples = [
    ...new Map(
      [...rows]
        .sort((a, b) => (unit === 'percent' ? a.value - b.value : b.value - a.value) || b.at - a.at)
        .map((r) => [r.fact.id, r]),
    ).values(),
  ]
  const filters = [
    q.urgency && URGENCY_NAMES[q.urgency],
    q.label && `label ${q.label}`,
    q.assignee && `assignee ${q.assignee}`,
    q.company,
    words.length && `“${words.join(' ')}”`,
  ].filter(Boolean)
  return {
    title: `${q.about === 'chats' ? 'Chats' : 'Tickets'}: ${MEASURE_TITLES[q.measure]}${q.by ? ` by ${q.by}` : ''}${filters.length ? ` (${filters.join(', ')})` : ''}`,
    from: period.from,
    to: period.to,
    about: q.about,
    measure: q.measure,
    unit,
    total: measure(rows),
    sample: rows.length,
    by: q.by,
    rows: inTime ? table.slice(-MAX_DAY_ROWS) : table.slice(0, MAX_ROWS),
    examples: examples.slice(0, MAX_EXAMPLES).map(({ fact, value }) => ({
      id: fact.id,
      about: q.about,
      reference: 'reference' in fact ? fact.reference : null,
      title: fact.title,
      value: unit === 'minutes' || q.measure === 'open' ? Math.round(value) : null,
    })),
  }
}

const hourName = (h: number) => `${String(h).padStart(2, '0')}:00`
function namesOf(
  row: { fact: TicketFact | ChatFact; at: number },
  by: ReportGroup,
  p: ReportPeriod,
  anyTime: boolean,
): string[] {
  const { fact } = row
  switch (by) {
    case 'day':
    case 'week':
    case 'month':
      return [anyTime ? startOf(dayOf(row.at, p.timeZone), by) : bucketOf(row.at, by, p)]
    case 'weekday':
      return [WEEKDAYS[(new Date(wallClock(row.at, p.timeZone)).getUTCDay() + 6) % 7]!]
    case 'hour':
      return [hourName(new Date(wallClock(row.at, p.timeZone)).getUTCHours())]
    case 'assignee':
      return [fact.assignee ?? 'Nobody']
    case 'company':
      return [fact.company ?? 'No company']
    default:
      if (!('labels' in fact)) return []
      if (by === 'label') return fact.labels.length ? fact.labels : ['No label']
      return [by === 'urgency' ? URGENCY_NAMES[fact.urgency] : fact.status]
  }
}

/** "12 min", "3 h 20 min", "2 days": minutes as people say them. */
export function spokenMinutes(minutes: number) {
  if (minutes < 1) return 'under a minute'
  if (minutes < 60) return `${Math.round(minutes)} min`
  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60)
    const m = Math.round(minutes % 60)
    return m && m < 60 && h < 10 ? `${h} h ${m} min` : `${Math.round(minutes / 60)} h`
  }
  const exact = minutes / 1440
  const days = exact < 10 ? Math.round(exact * 10) / 10 : Math.round(exact)
  return `${days} ${days === 1 ? 'day' : 'days'}`
}
export function reportValue(value: number | null, unit: ReportAnswer['unit']) {
  if (value === null) return '–'
  return unit === 'minutes' ? spokenMinutes(value) : unit === 'percent' ? `${value}%` : value.toLocaleString('en')
}

/** Pictures and links in an answer could carry its text to someone else's server; it needs neither. */
export function plainAnswer(text: string) {
  return text
    .replace(/!\[[^\]]*\](\([^)]*\)|\[[^\]]*\])/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/!\[/g, '[')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
}

/**
 * How an answer is drawn. AI chooses one for each question it asks; it has no way to give a value, so it can't make one
 * up (rfcs/0012-answers-as-interfaces.md).
 */
export const REPORT_VIEWS = ['number', 'bars', 'line', 'table', 'tickets'] as const
export type ReportView = (typeof REPORT_VIEWS)[number]
export interface ReportBlock {
  view: ReportView
  answer: ReportAnswer
}

const TIME_GROUPS: readonly (ReportGroup | null)[] = ['day', 'week', 'month']

/** The view that was asked for when it fits the question, otherwise the one that does. */
export function fittingView(view: ReportView, by: ReportGroup | null): ReportView {
  if (!by) return view === 'tickets' ? 'tickets' : 'number'
  if (view === 'line') return TIME_GROUPS.includes(by) ? 'line' : 'bars'
  return view === 'number' || view === 'tickets' ? (TIME_GROUPS.includes(by) ? 'line' : 'bars') : view
}

/** The sentence above an answer. Tenzi writes it, not AI: small models misquote and misread even numbers they are given. */
export function sayAnswer(blocks: ReportBlock[]) {
  const counted = blocks.filter((b) => b.answer.sample)
  if (!counted.length) return 'Nothing matches that in these days.'
  if (counted.length > 1) return 'Here’s what Tenzi counted.'
  const a = counted[0]!.answer
  const total = reportValue(a.total, a.unit)
  const things = `${total} ${a.about === 'chats' ? 'support chat' : 'ticket'}${a.total === 1 ? '' : 's'}`
  const most = a.rows.reduce<ReportAnswer['rows'][number] | null>(
    (top, r) => ((r.value ?? 0) > (top?.value ?? 0) ? r : top),
    null,
  )
  if (a.unit === 'count' && most && a.by === 'hour') return `Busiest at ${most.name}: ${most.value} of ${total}.`
  if (a.unit === 'count' && most && a.by === 'weekday') return `Busiest on ${most.name}: ${most.value} of ${total}.`
  if (a.unit === 'count' && most && a.by && !TIME_GROUPS.includes(a.by))
    return `Most: ${most.name}, ${most.value} of ${total}.`
  if (a.unit === 'percent') return `${total} of SLA targets met.`
  if (a.unit === 'minutes') return `Typically ${total}.`
  if (a.measure !== 'open') return `${things} ${a.measure}.`
  const longest = a.examples[0]?.value
  return `${things} open now.${longest ? ` The longest wait is ${spokenMinutes(longest)}.` : ''}`
}
