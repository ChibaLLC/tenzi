/**
 * SLA timers (rfcs/0009-sla-timers.md): business hours, and the clock of a ticket's first reply and resolution. Pure:
 * shared by the server, the pages and the tests. Times are milliseconds since 1970.
 */

export const SLA_TIMERS = ['first_reply', 'resolution'] as const
export type SlaTimer = (typeof SLA_TIMERS)[number]

/** Minutes since midnight. */
export interface SlaHours {
  from: number
  to: number
}
export interface SlaTarget {
  /** Minutes; null for no target. */
  firstReply: number | null
  resolution: number | null
  /** Count nights and weekends too. */
  aroundTheClock: boolean
}
export interface SlaSettings {
  enabled: boolean
  timeZone: string
  /** Monday first; null for a day off. */
  hours: (SlaHours | null)[]
  targets: Record<TicketUrgency, SlaTarget>
}

const NINE_TO_FIVE: SlaHours = { from: 9 * 60, to: 17 * 60 }
export const SLA_DEFAULTS: SlaSettings = {
  enabled: false,
  timeZone: 'UTC',
  hours: [...Array.from({ length: 5 }, () => NINE_TO_FIVE), null, null],
  targets: {
    Default: { firstReply: 8 * 60, resolution: 40 * 60, aroundTheClock: false },
    Urgent: { firstReply: 2 * 60, resolution: 16 * 60, aroundTheClock: false },
    Emergency: { firstReply: 30, resolution: 4 * 60, aroundTheClock: true },
  },
}

/** Part of the target that is left when the team is warned. */
export const SLA_WARN_AT = 0.2
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** Stops a search that can't end, such as hours nobody works. Far beyond the longest target. */
const MAX_DAYS = 4000

// --- business hours ----------------------------------------------------------------------------------------------------

export type SlaCalendar = Pick<SlaSettings, 'timeZone' | 'hours'> | null

const formats = new Map<string, Intl.DateTimeFormat>()
function wallClock(at: number, timeZone: string) {
  let format = formats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formats.set(timeZone, format)
  }
  const part: Record<string, number> = {}
  for (const { type, value } of format.formatToParts(at)) part[type] = Number(value)
  return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second)
}

/** The moment a clock on the wall in `timeZone` shows `wall` (a UTC date holding local fields). */
function momentOf(wall: number, timeZone: string) {
  let at = wall
  // Twice, for the days the clocks change.
  for (let i = 0; i < 2; i++) at += wall - wallClock(at, timeZone)
  return at
}

/** The working hours of each local day from the one `at` is in, as moments. */
function* workingSpans(at: number, calendar: NonNullable<SlaCalendar>) {
  const first = Math.floor(wallClock(at, calendar.timeZone) / DAY) * DAY
  for (let i = 0; i < MAX_DAYS; i++) {
    const day = first + i * DAY
    const hours = calendar.hours[(new Date(day).getUTCDay() + 6) % 7]
    if (!hours) {
      yield { from: 0, to: 0, day }
      continue
    }
    yield {
      from: momentOf(day + hours.from * MINUTE, calendar.timeZone),
      to: momentOf(day + hours.to * MINUTE, calendar.timeZone),
      day,
    }
  }
}

/** Working time between two moments; negative when `to` is before `from`. A null calendar works around the clock. */
export function workBetween(from: number, to: number, calendar: SlaCalendar): number {
  if (!calendar) return to - from
  if (to < from) return -workBetween(to, from, calendar)
  let total = 0
  for (const span of workingSpans(from, calendar)) {
    // A day's margin, because local days don't start at midnight UTC.
    if (span.day - DAY > to) break
    total += Math.max(0, Math.min(span.to, to) - Math.max(span.from, from))
  }
  return total
}

/** The moment `duration` of working time has passed since `from`. */
export function addWork(from: number, duration: number, calendar: SlaCalendar): number {
  if (!calendar) return from + duration
  let left = duration
  for (const span of workingSpans(from, calendar)) {
    const start = Math.max(span.from, from)
    if (span.to <= start) continue
    if (span.to - start >= left) return start + left
    left -= span.to - start
  }
  return from + duration
}

// --- one timer -----------------------------------------------------------------------------------------------------------

export interface SlaClock {
  /** Minutes. */
  target: number
  dueAt: number
  warnAt: number
  /** Not running since: waiting for the customer, or the ticket is finished. */
  pausedAt: number | null
  /** The team did it: the first reply was sent. */
  doneAt: number | null
  /** What the team was told: 0 nothing, 1 the warning, 2 the miss. */
  told: 0 | 1 | 2
}

function place(clock: SlaClock, at: number, left: number, calendar: SlaCalendar): SlaClock {
  const dueAt = left > 0 ? addWork(at, left, calendar) : at
  const warnAt = addWork(at, Math.max(0, left - clock.target * MINUTE * SLA_WARN_AT), calendar)
  // Time was added, so an earlier warning or miss may come again.
  const told = dueAt <= at ? clock.told : warnAt <= at ? (Math.min(clock.told, 1) as 0 | 1) : 0
  return { ...clock, dueAt, warnAt, told }
}

export function startClock(at: number, target: number | null, calendar: SlaCalendar): SlaClock | null {
  if (!target) return null
  const clock: SlaClock = { target, dueAt: at, warnAt: at, pausedAt: null, doneAt: null, told: 0 }
  return place(clock, at, target * MINUTE, calendar)
}

export function pauseClock(clock: SlaClock, at: number): SlaClock {
  return clock.doneAt || clock.pausedAt ? clock : { ...clock, pausedAt: at }
}

/** Goes on where it stopped. One that was already late stays late. */
export function resumeClock(clock: SlaClock, at: number, calendar: SlaCalendar): SlaClock {
  if (clock.doneAt || !clock.pausedAt) return clock
  const left = workBetween(clock.pausedAt, clock.dueAt, calendar)
  const running = { ...clock, pausedAt: null }
  if (left <= 0) return running
  const next = place(running, at, left, calendar)
  // Moving on isn't news: nobody is warned twice about the same target.
  return { ...next, told: clock.told }
}

export function finishClock(clock: SlaClock, at: number): SlaClock {
  return clock.doneAt ? clock : { ...clock, doneAt: at, pausedAt: null }
}

/** Another target, after the urgency changed: the time already used counts. */
export function retargetClock(
  clock: SlaClock | null,
  target: number | null,
  at: number,
  before: SlaCalendar,
  after: SlaCalendar,
  startedAt: number,
): SlaClock | null {
  if (clock?.doneAt) return clock
  if (!target) return null
  const from = clock?.pausedAt ?? at
  const used = clock
    ? clock.target * MINUTE - workBetween(from, clock.dueAt, before)
    : workBetween(startedAt, from, after)
  const next: SlaClock = {
    ...(clock ?? { pausedAt: null, doneAt: null }),
    target,
    dueAt: 0,
    warnAt: 0,
    told: clock?.told ?? 0,
  }
  return place(next, from, target * MINUTE - used, after)
}

/** The next moment somebody should be told something, and what. */
export function nextNotice(clock: SlaClock | null): { at: number; told: 1 | 2 } | null {
  if (!clock || clock.doneAt || clock.pausedAt || clock.told === 2) return null
  return clock.told === 0 ? { at: clock.warnAt, told: 1 } : { at: clock.dueAt, told: 2 }
}

// --- what the pages show ---------------------------------------------------------------------------------------------------

export type SlaState = 'running' | 'soon' | 'late' | 'paused' | 'met' | 'missed'
export interface SlaTimerDTO {
  timer: SlaTimer
  state: SlaState
  warnAt: number
  dueAt: number
  /** When it was done, for `met` and `missed`. */
  doneAt: number | null
}

export function clockState(clock: SlaClock, finished: boolean, now: number): SlaState {
  const doneAt = clock.doneAt ?? (finished ? clock.pausedAt : null)
  if (doneAt) return doneAt <= clock.dueAt ? 'met' : 'missed'
  if (clock.pausedAt) return clock.pausedAt > clock.dueAt ? 'late' : 'paused'
  if (now >= clock.dueAt) return 'late'
  return now >= clock.warnAt ? 'soon' : 'running'
}

/** A timer as it stands now, some time after the server sent it. */
export function slaNow(t: SlaTimerDTO, now: number): SlaTimerDTO {
  if (t.state !== 'running' && t.state !== 'soon') return t
  return { ...t, state: now >= t.dueAt ? 'late' : now >= t.warnAt ? 'soon' : 'running' }
}

/** "45m", "3h 20m", "2d 4h": how long, in two units at most. */
export function shortDuration(ms: number) {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / MINUTE))
  const parts: [number, string][] = [
    [Math.floor(minutes / 1440), 'd'],
    [Math.floor((minutes % 1440) / 60), 'h'],
    [minutes % 60, 'm'],
  ]
  const first = parts.findIndex(([n]) => n > 0)
  return parts
    .slice(first, first + 2)
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n}${unit}`)
    .join(' ')
}

const NAMES: Record<SlaTimer, string> = { first_reply: 'First reply', resolution: 'Resolution' }

/** One line about a timer: "First reply due in 2h", "Resolution 3h late". */
export function slaText(t: SlaTimerDTO, now: number) {
  const name = NAMES[t.timer]
  switch (t.state) {
    case 'met':
      return `${name} on time`
    case 'missed':
      return `${name} ${shortDuration(t.doneAt! - t.dueAt)} late`
    case 'late':
      return `${name} ${shortDuration(now - t.dueAt)} late`
    case 'paused':
      return `${name} paused`
    default:
      return `${name} due in ${shortDuration(t.dueAt - now)}`
  }
}

/** The timer worth showing in a list: a late one, else the one due first. Nothing once both are done. */
export function slaHeadline(timers: SlaTimerDTO[]) {
  const open = timers.filter((t) => t.state === 'late' || t.state === 'soon' || t.state === 'running')
  return open.sort((a, b) => a.dueAt - b.dueAt)[0] ?? null
}
