import type { H3Event } from 'h3'
import { and, asc, eq, lte } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from 'hub:db'

/**
 * SLA timers (rfcs/0009-sla-timers.md). The event log (server/utils/events.ts) calls `followSla` after every change to a
 * ticket; the every-minute job calls `sendSlaNotices`. The clocks themselves are in shared/utils/sla.ts.
 */
const log = useLogger('sla')
const s = schema.ticketSla
type SlaRow = typeof s.$inferSelect
type TicketRow = typeof schema.tickets.$inferSelect

const minutes = z
  .number()
  .int()
  .min(1)
  .max(60 * 24 * 365)
const target = z.object({
  firstReply: minutes.nullable(),
  resolution: minutes.nullable(),
  aroundTheClock: z.boolean(),
})
const hours = z
  .object({ from: z.number().int().min(0).max(1439), to: z.number().int().min(1).max(1440) })
  .refine((h) => h.from < h.to, 'The day must end after it starts')
export const slaSettingsShape = z
  .object({
    enabled: z.boolean(),
    timeZone: z.string().refine(isTimeZone, 'Unknown time zone'),
    hours: z.array(hours.nullable()).length(7),
    targets: z.object({ Default: target, Urgent: target, Emergency: target }),
  })
  .refine((v) => v.hours.some(Boolean), { message: 'Choose at least one working day', path: ['hours'] })

export async function slaSettings(): Promise<SlaSettings> {
  return (await getSetting('sla', slaSettingsShape)) ?? SLA_DEFAULTS
}

function calendarFor(settings: SlaSettings, urgency: TicketUrgency): SlaCalendar {
  return settings.targets[urgency].aroundTheClock ? null : settings
}
const finished = (status: TicketStatus) => status === 'Resolved' || status === 'Closed'

// --- following a ticket ----------------------------------------------------------------------------------------------

type Clocks = Pick<SlaRow, 'firstReply' | 'resolution' | 'urgency' | 'status'>

/** The clocks after a change of urgency or status at `at`. */
export function moveClocks(
  clocks: Clocks,
  ticket: Pick<TicketRow, 'urgency' | 'status' | 'createdAt'>,
  settings: SlaSettings,
  at: number,
): Clocks {
  let { firstReply, resolution } = clocks
  if (ticket.urgency !== clocks.urgency) {
    const before = calendarFor(settings, clocks.urgency)
    const after = calendarFor(settings, ticket.urgency)
    const target = settings.targets[ticket.urgency]
    const opened = ticket.createdAt.getTime()
    firstReply = retargetClock(firstReply, target.firstReply, at, before, after, opened)
    resolution = retargetClock(resolution, target.resolution, at, before, after, opened)
  }
  if (ticket.status !== clocks.status) {
    const calendar = calendarFor(settings, ticket.urgency)
    const run = (clock: SlaClock | null, running: boolean) =>
      clock && (running ? resumeClock(clock, at, calendar) : pauseClock(clock, at))
    firstReply = run(firstReply, !finished(ticket.status))
    resolution = run(resolution, ticket.status === 'Open')
  }
  return { firstReply, resolution, urgency: ticket.urgency, status: ticket.status }
}

function nextNoticeAt(clocks: Pick<Clocks, 'firstReply' | 'resolution'>) {
  const next = [nextNotice(clocks.firstReply), nextNotice(clocks.resolution)].flatMap((n) => (n ? [n.at] : []))
  return next.length ? new Date(Math.min(...next)) : null
}

/** Saves clocks unless somebody else did first. Answers whether it was saved. */
async function saveClocks(row: SlaRow, clocks: Clocks) {
  const [saved] = await db
    .update(s)
    .set({ ...clocks, nextNoticeAt: nextNoticeAt(clocks), revision: row.revision + 1 })
    .where(and(eq(s.ticketId, row.ticketId), eq(s.revision, row.revision)))
    .returning()
  return saved ?? null
}

/** Called for every recorded event about a ticket. */
export async function followSla(event: H3Event, row: EventRow) {
  if (!['ticket.created', 'ticket.updated', 'ticket.comment.created'].includes(row.type)) return
  const settings = await slaSettings()
  if (!settings.enabled) return
  const data = row.data as { id: number; ticketId?: number; internal?: boolean; authorIsInternal?: boolean }
  const at = row.occurredAt.getTime()
  const ticketId = row.type === 'ticket.comment.created' ? data.ticketId! : data.id
  if (
    row.type === 'ticket.comment.created' &&
    (data.internal || !data.authorIsInternal || row.actorType === 'automation')
  )
    return

  if (row.type === 'ticket.created') await startSla(ticketId, settings)
  for (let tries = 0; tries < 5; tries++) {
    const [current] = await db.select().from(s).where(eq(s.ticketId, ticketId))
    if (!current) return
    const ticket = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, ticketId) })
    if (!ticket) return
    const clocks = moveClocks(current, ticket, settings, at)
    if (row.type === 'ticket.comment.created' && clocks.firstReply)
      clocks.firstReply = finishClock(clocks.firstReply, at)
    const same =
      JSON.stringify([clocks.firstReply, clocks.resolution]) ===
      JSON.stringify([current.firstReply, current.resolution])
    if (same && clocks.urgency === current.urgency && clocks.status === current.status) break
    if (await saveClocks(current, clocks)) break
  }
  await announceSla(event, ticketId)
}

/** Only for tickets of people outside the team. */
async function startSla(ticketId: number, settings: SlaSettings) {
  const [row] = await db
    .select({ ticket: schema.tickets, role: schema.users.role, isGuest: schema.users.isGuest })
    .from(schema.tickets)
    .innerJoin(schema.users, eq(schema.tickets.creatorId, schema.users.id))
    .where(eq(schema.tickets.id, ticketId))
  if (!row || isInternal(row)) return
  const { urgency, createdAt } = row.ticket
  const target = settings.targets[urgency]
  const calendar = calendarFor(settings, urgency)
  const opened = createdAt.getTime()
  const clocks = {
    firstReply: startClock(opened, target.firstReply, calendar),
    resolution: startClock(opened, target.resolution, calendar),
  }
  await db
    .insert(s)
    .values({ ticketId, urgency, status: 'Open', ...clocks, nextNoticeAt: nextNoticeAt(clocks) })
    .onConflictDoNothing()
}

// --- what the team sees ----------------------------------------------------------------------------------------------

function toTimers(row: SlaRow, now: number): SlaTimerDTO[] {
  const done = finished(row.status)
  return SLA_TIMERS.flatMap((timer) => {
    const clock = timer === 'first_reply' ? row.firstReply : row.resolution
    if (!clock) return []
    // Closed without an answer: there is nothing left to time.
    if (timer === 'first_reply' && done && !clock.doneAt) return []
    const state = clockState(clock, done, now)
    return [
      {
        timer,
        state,
        warnAt: clock.warnAt,
        dueAt: clock.dueAt,
        doneAt: clock.doneAt ?? (done ? clock.pausedAt : null),
      },
    ]
  })
}

/** Timers per ticket. Never send them to anyone outside the team. */
export async function slaTimers(ticketIds: number[]) {
  const map = new Map<number, SlaTimerDTO[]>()
  if (!ticketIds.length || !(await slaSettings()).enabled) return map
  const now = Date.now()
  for (const row of await db.select().from(s).where(inList(s.ticketId, ticketIds)))
    map.set(row.ticketId, toTimers(row, now))
  return map
}

async function announceSla(event: H3Event, ticketId: number) {
  const sla = (await slaTimers([ticketId])).get(ticketId)
  if (sla) publish(event, channels.members, { type: 'ticket.sla', body: { ticketId, sla } })
}

// --- warnings and misses -----------------------------------------------------------------------------------------------

/** At most this many tickets per run; the rest follow a minute later. */
const NOTICES_PER_RUN = 50

/** Every minute: tells the team about targets that are nearly or just missed. */
export async function sendSlaNotices(event: H3Event) {
  if (!(await slaSettings()).enabled) return { told: 0 }
  const now = Date.now()
  const due = await db
    .select()
    .from(s)
    .where(lte(s.nextNoticeAt, new Date(now)))
    .orderBy(asc(s.nextNoticeAt))
    .limit(NOTICES_PER_RUN)
  let told = 0
  for (const row of due) {
    const clocks: Clocks = {
      firstReply: row.firstReply,
      resolution: row.resolution,
      urgency: row.urgency,
      status: row.status,
    }
    const news: { timer: SlaTimer; told: 1 | 2; dueAt: number }[] = []
    for (const key of ['firstReply', 'resolution'] as const) {
      // After a pause of the server only the miss is worth telling, not the warning before it.
      for (let next = nextNotice(clocks[key]); next && next.at <= now; next = nextNotice(clocks[key])) {
        const clock: SlaClock = { ...clocks[key]!, told: next.told }
        clocks[key] = clock
        const timer = key === 'firstReply' ? 'first_reply' : 'resolution'
        const before = news.findIndex((n) => n.timer === timer)
        if (before >= 0) news.splice(before, 1)
        news.push({ timer, told: next.told, dueAt: clock.dueAt })
      }
    }
    // Saved first: another server that got here at the same time finds it done.
    if (!(await saveClocks(row, clocks))) continue
    const ticket = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, row.ticketId) })
    if (!ticket) continue
    for (const item of news) {
      await tellTeam(event, ticket, item, now).catch((error) =>
        log.error('notice failed', {
          ticketId: ticket.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      told++
    }
    await announceSla(event, ticket.id)
  }
  if (told) log.info('told the team about targets', { told })
  return { told }
}

async function tellTeam(
  event: H3Event,
  ticket: TicketRow,
  news: { timer: SlaTimer; told: 1 | 2; dueAt: number },
  now: number,
) {
  const what = news.timer === 'first_reply' ? 'First reply' : 'Resolution'
  const when = news.told === 2 ? 'late' : `due in ${shortDuration(news.dueAt - now)}`
  const people = await withoutSuspended(ticket.assigneeId ? [ticket.assigneeId] : await staffIds())
  await notify(event, people, {
    type: 'ticket',
    message: `${what} ${when}: ${quotedTitle(ticket)}`,
    summary: `${what} ${when}`,
    link: ticketLink(ticket),
  })
  const type = news.told === 2 ? 'ticket.sla.missed' : 'ticket.sla.warning'
  const data = { ...(await ticketDTO(ticket)), timer: news.timer, dueAt: new Date(news.dueAt).toISOString() }
  // Its own kind of subject, so the next change of the ticket is still compared with the ticket.
  const row = await recordEvent(event, type, { type: 'ticket.sla', id: String(ticket.id) }, data)
  await runAutomations(event, row)
}
