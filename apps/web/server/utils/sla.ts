import type { H3Event } from 'h3'
import { and, asc, eq, inArray, isNull, lte, min, notInArray, or } from 'drizzle-orm'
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

const finished = (status: TicketStatus) => status === 'Resolved' || status === 'Closed'

// --- following a ticket ----------------------------------------------------------------------------------------------

/** Accounts whose public replies aren't an answer: an automatic "we got it" isn't one. */
const NOT_AN_ANSWER = ['automations', 'ai']

/** When the team first answered the ticket in public, if it did: a reply by an admin, member or app, not an automation. */
async function firstTeamReplyAt(ticketId: number) {
  const c = schema.comments
  const u = schema.users
  const [row] = await db
    .select({ at: min(c.createdAt) })
    .from(c)
    .innerJoin(u, eq(c.authorId, u.id))
    .where(
      and(
        eq(c.ticketId, ticketId),
        eq(c.internal, false),
        eq(u.isGuest, false),
        inArray(u.role, [...INTERNAL_ROLES]),
        or(isNull(u.botAppId), notInArray(u.botAppId, NOT_AN_ANSWER)),
      ),
    )
  return row?.at ? new Date(row.at).getTime() : null
}

function nextNoticeAt(clocks: Pick<SlaClocks, 'firstReply' | 'resolution'>) {
  const next = [nextNotice(clocks.firstReply), nextNotice(clocks.resolution)].flatMap((n) => (n ? [n.at] : []))
  return next.length ? new Date(Math.min(...next)) : null
}

/** Saves clocks unless somebody else did first. Answers whether it was saved. */
async function saveClocks(row: SlaRow, clocks: SlaClocks) {
  const [saved] = await db
    .update(s)
    .set({ ...clocks, nextNoticeAt: nextNoticeAt(clocks), revision: row.revision + 1 })
    .where(and(eq(s.ticketId, row.ticketId), eq(s.revision, row.revision)))
    .returning()
  return saved ?? null
}

const same = (a: SlaClocks, b: SlaClocks) =>
  JSON.stringify([a.firstReply, a.resolution, a.urgency, a.status]) ===
  JSON.stringify([b.firstReply, b.resolution, b.urgency, b.status])

/**
 * Called for every recorded event about a ticket. Timers that run keep following their ticket while SLA timers are off,
 * so turning them on again doesn't warn about tickets answered or closed in between; only new timers and the news wait.
 */
export async function followSla(event: H3Event, row: EventRow) {
  if (!slaEventAction(row, true)) return
  const settings = await slaSettings()
  const action = slaEventAction(row, settings.enabled)
  if (!action) return
  const data = row.data as { id: number; ticketId?: number }
  const at = row.occurredAt.getTime()
  const ticketId = action === 'answer' ? data.ticketId! : data.id
  if (action === 'start') await startSla(ticketId, settings)
  for (let tries = 0; tries < 5; tries++) {
    const [current] = await db.select().from(s).where(eq(s.ticketId, ticketId))
    if (!current) return
    const ticket = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, ticketId) })
    if (!ticket) return
    const answered = needsAnswered(current, ticket, settings) && (await firstTeamReplyAt(ticketId)) !== null
    const clocks = moveClocks(
      current,
      { ...ticket, openedAt: ticket.createdAt.getTime() },
      settings,
      current.calendar,
      at,
      answered,
    )
    if (action === 'answer' && clocks.firstReply) clocks.firstReply = finishClock(clocks.firstReply, at)
    if (same(clocks, current)) break
    if (await saveClocks(current, clocks)) break
  }
  if (settings.enabled) await announceSla(event, ticketId)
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
  // A ticket made from a support chat may already hold the team's answer.
  const clocks = startClocks({ urgency, openedAt: createdAt.getTime() }, settings, await firstTeamReplyAt(ticketId))
  await db
    .insert(s)
    .values({ ticketId, status: 'Open', ...clocks, nextNoticeAt: nextNoticeAt(clocks) })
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

/**
 * At most this many tickets per run; the rest follow a minute later. Each costs a few dozen queries and calls (more for
 * a big team), and a Worker invocation has a limit: tickets that arrived over a weekend all fall due at once.
 */
export const SLA_NOTICES_PER_RUN = 20

/** Every minute: tells the team about targets that are nearly or just missed. */
export async function sendSlaNotices(event: H3Event) {
  const settings = await slaSettings()
  if (!settings.enabled) return { told: 0 }
  const now = Date.now()
  const due = await db
    .select()
    .from(s)
    .where(lte(s.nextNoticeAt, new Date(now)))
    .orderBy(asc(s.nextNoticeAt))
    .limit(SLA_NOTICES_PER_RUN)
  let told = 0
  for (const row of due) {
    const ticket = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, row.ticketId) })
    if (!ticket) continue
    // In case the event log missed a change (it failed, or is still on its way): the ticket as it is now. Its first
    // reply timer is never created here, and its last change is the best guess of when it happened.
    const current = moveClocks(
      row,
      { ...ticket, openedAt: ticket.createdAt.getTime() },
      settings,
      row.calendar,
      Math.min(now, (ticket.updatedAt ?? ticket.createdAt).getTime()),
      true,
    )
    const { clocks, news } = dueNotices(current, now)
    // Saved first: another server that got here at the same time finds it done.
    if (!(await saveClocks(row, clocks))) continue
    for (const item of news) {
      await tellTeam(event, ticket, item, now)
      told++
    }
    await announceSla(event, ticket.id).catch((error) => failed(ticket.id, 'announce', error))
  }
  if (told) log.info('told the team about targets', { told })
  return { told }
}

function failed(ticketId: number, step: string, error: unknown) {
  log.error('notice failed', { ticketId, step, error: error instanceof Error ? error.message : String(error) })
}

/** The notification, the event (webhooks) and the automations: one failing doesn't stop the others. */
async function tellTeam(event: H3Event, ticket: TicketRow, news: SlaNews, now: number) {
  const what = news.timer === 'first_reply' ? 'First reply' : 'Resolution'
  const when = news.told === 2 ? 'late' : `due in ${shortDuration(news.dueAt - now)}`
  const type = news.told === 2 ? 'ticket.sla.missed' : 'ticket.sla.warning'
  await runSeparately(
    {
      notify: async () => {
        // Never anyone outside the team, nor an app: an assignee who isn't an admin or member any more leaves it to them.
        const people = await withoutSuspended(slaRecipients(ticket.assigneeId, await staffIds()))
        await notify(event, people, {
          type: 'ticket',
          message: `${what} ${when}: ${quotedTitle(ticket)}`,
          summary: `${what} ${when}`,
          link: ticketLink(ticket),
        })
      },
      event: async () => {
        const data = { ...(await ticketDTO(ticket)), timer: news.timer, dueAt: new Date(news.dueAt).toISOString() }
        // Its own kind of subject, so the next change of the ticket is still compared with the ticket.
        const row = await recordEvent(event, type, { type: 'ticket.sla', id: String(ticket.id) }, data)
        await runAutomations(event, row)
      },
    },
    (step, error) => failed(ticket.id, step, error),
  )
}
