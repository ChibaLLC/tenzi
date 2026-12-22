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
export function wallClock(at: number, timeZone: string) {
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
export function momentOf(wall: number, timeZone: string) {
  let at = wall
  // Twice, for the days the clocks change.
  for (let i = 0; i < 2; i++) at += wall - wallClock(at, timeZone)
  return at
}

/** The working hours of each local day from the one `at` is in, as moments: forwards, or backwards with `step` -1. */
function* workingSpans(at: number, calendar: NonNullable<SlaCalendar>, step: 1 | -1 = 1) {
  const first = Math.floor(wallClock(at, calendar.timeZone) / DAY) * DAY
  for (let i = 0; i < MAX_DAYS; i++) {
    const day = first + step * i * DAY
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

/** The moment `duration` of working time before `from`. */
export function subtractWork(from: number, duration: number, calendar: SlaCalendar): number {
  if (!calendar) return from - duration
  let left = duration
  for (const span of workingSpans(from, calendar, -1)) {
    const end = Math.min(span.to, from)
    if (end <= span.from) continue
    if (end - span.from >= left) return end - left
    left -= end - span.from
  }
  return from - duration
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
  /** Counts nights and weekends too, instead of the ticket's business hours. */
  aroundTheClock?: boolean
}

/** `addWork` for any sign: a negative `duration` goes back in time, so a late timer keeps how late it is. */
function moveWork(at: number, duration: number, calendar: SlaCalendar) {
  return duration >= 0 ? addWork(at, duration, calendar) : subtractWork(at, -duration, calendar)
}

function place(clock: SlaClock, at: number, left: number, calendar: SlaCalendar): SlaClock {
  const dueAt = moveWork(at, left, calendar)
  const warnAt = Math.min(dueAt, moveWork(at, left - clock.target * MINUTE * SLA_WARN_AT, calendar))
  const aroundTheClock = calendar === null
  // Time was added, so an earlier warning or miss may come again.
  const told = dueAt <= at ? clock.told : warnAt <= at ? (Math.min(clock.told, 1) as 0 | 1) : 0
  return { ...clock, dueAt, warnAt, told, aroundTheClock }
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

/** Done at `at`; for a timer that stood still (the ticket was closed), when it stopped. */
export function finishClock(clock: SlaClock, at: number): SlaClock {
  return clock.doneAt ? clock : { ...clock, doneAt: Math.min(at, clock.pausedAt ?? at), pausedAt: null }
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

// --- both timers of a ticket ---------------------------------------------------------------------------------------------

/** Business hours as they were when the ticket was opened: settings changed later don't move its timers. */
export type SlaBusinessHours = Pick<SlaSettings, 'timeZone' | 'hours'>

export interface SlaClocks {
  firstReply: SlaClock | null
  resolution: SlaClock | null
  /** Urgency and status the clocks were last set for. */
  urgency: TicketUrgency
  status: TicketStatus
}

const isFinished = (status: TicketStatus) => status === 'Resolved' || status === 'Closed'

/** The calendar a timer counts in. */
export function clockCalendar(clock: Pick<SlaClock, 'aroundTheClock'>, hours: SlaBusinessHours): SlaCalendar {
  return clock.aroundTheClock ? null : { timeZone: hours.timeZone, hours: hours.hours }
}

/**
 * The timers of a ticket just opened at `openedAt`. `answeredAt`: the team's first public reply, when there already is
 * one (a ticket made from a support chat the team answered).
 */
export function startClocks(
  ticket: { urgency: TicketUrgency; openedAt: number },
  settings: SlaSettings,
  answeredAt: number | null,
): Omit<SlaClocks, 'status'> & { calendar: SlaBusinessHours } {
  const target = settings.targets[ticket.urgency]
  const calendar = target.aroundTheClock ? null : settings
  const firstReply = startClock(ticket.openedAt, target.firstReply, calendar)
  return {
    firstReply: firstReply && answeredAt !== null ? finishClock(firstReply, answeredAt) : firstReply,
    resolution: startClock(ticket.openedAt, target.resolution, calendar),
    urgency: ticket.urgency,
    calendar: { timeZone: settings.timeZone, hours: settings.hours },
  }
}

/** Whether `moveClocks` needs to know if the team already answered: a first reply timer is about to be created. */
export function needsAnswered(clocks: SlaClocks, ticket: { urgency: TicketUrgency }, settings: SlaSettings) {
  return ticket.urgency !== clocks.urgency && !clocks.firstReply && !!settings.targets[ticket.urgency].firstReply
}

/**
 * The clocks after the ticket's urgency or status changed at `at`. A new urgency brings its target and whether it
 * counts day and night from today's `settings`; business hours stay the ticket's own (`hours`). A timer the old urgency
 * didn't have starts as if it had run since the ticket was opened, but not for what is already done: nothing for a
 * finished ticket, no first reply timer once the team answered (`answered`).
 */
export function moveClocks(
  clocks: SlaClocks,
  ticket: { urgency: TicketUrgency; status: TicketStatus; openedAt: number },
  settings: SlaSettings,
  hours: SlaBusinessHours,
  at: number,
  answered: boolean,
): SlaClocks {
  let { firstReply, resolution } = clocks
  const finished = isFinished(ticket.status)
  if (ticket.urgency !== clocks.urgency) {
    const target = settings.targets[ticket.urgency]
    const after = target.aroundTheClock ? null : clockCalendar({}, hours)
    const retarget = (clock: SlaClock | null, minutes: number | null, skip: boolean) =>
      !clock && skip
        ? null
        : retargetClock(clock, minutes, at, clock && clockCalendar(clock, hours), after, ticket.openedAt)
    firstReply = retarget(firstReply, target.firstReply, finished || answered)
    resolution = retarget(resolution, target.resolution, finished)
  }
  // Each timer runs or stands still as the status says: the first reply until the ticket is finished, the resolution
  // only while it's Open.
  const run = (clock: SlaClock | null, running: boolean) =>
    clock && (running ? resumeClock(clock, at, clockCalendar(clock, hours)) : pauseClock(clock, at))
  firstReply = run(firstReply, !finished)
  resolution = run(resolution, ticket.status === 'Open')
  return { firstReply, resolution, urgency: ticket.urgency, status: ticket.status }
}

export interface SlaNews {
  timer: SlaTimer
  told: 1 | 2
  dueAt: number
}

/** What is due to be told at `now`, and the clocks once it was. After a pause of the server only the miss is told. */
export function dueNotices(clocks: SlaClocks, now: number) {
  const next: SlaClocks = { ...clocks }
  const news: SlaNews[] = []
  for (const key of ['firstReply', 'resolution'] as const) {
    const timer: SlaTimer = key === 'firstReply' ? 'first_reply' : 'resolution'
    for (let notice = nextNotice(next[key]); notice && notice.at <= now; notice = nextNotice(next[key])) {
      const clock: SlaClock = { ...next[key]!, told: notice.told }
      next[key] = clock
      const before = news.findIndex((n) => n.timer === timer)
      if (before >= 0) news.splice(before, 1)
      news.push({ timer, told: notice.told, dueAt: clock.dueAt })
    }
  }
  return { clocks: next, news }
}

/**
 * What an event in the event log does to a ticket's timers: `start` them (a new ticket), `answer` the first reply (a
 * public reply by the team, not by an automation), or `follow` the ticket's urgency and status. Running timers follow
 * their ticket even while SLA timers are off, so turning them on again doesn't warn about tickets settled in between.
 */
export function slaEventAction(
  event: { type: string; actorType: string; data: unknown },
  enabled: boolean,
): 'start' | 'answer' | 'follow' | null {
  if (event.type === 'ticket.created') return enabled ? 'start' : 'follow'
  if (event.type === 'ticket.updated') return 'follow'
  if (event.type !== 'ticket.comment.created') return null
  const data = event.data as { internal?: boolean; authorIsInternal?: boolean }
  const automatic = event.actorType === 'automation' || event.actorType === 'ai'
  return data.internal || !data.authorIsInternal || automatic ? null : 'answer'
}

/** Who hears about a ticket's targets: its assignee while they are an admin or member, else every admin and member. */
export function slaRecipients(assigneeId: string | null, staff: string[]) {
  return assigneeId && staff.includes(assigneeId) ? [assigneeId] : staff
}

/** Runs each step even when one before it fails; failures go to `failed`. */
export async function runSeparately(
  steps: Record<string, () => Promise<unknown>>,
  failed: (step: string, error: unknown) => void,
) {
  for (const [name, step] of Object.entries(steps)) {
    try {
      await step()
    } catch (error) {
      failed(name, error)
    }
  }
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
