import { describe, expect, it } from 'vitest'
import {
  SLA_DEFAULTS,
  addWork,
  clockState,
  finishClock,
  nextNotice,
  pauseClock,
  resumeClock,
  retargetClock,
  shortDuration,
  slaHeadline,
  slaNow,
  startClock,
  startClocks,
  dueNotices,
  moveClocks,
  needsAnswered,
  runSeparately,
  slaEventAction,
  slaRecipients,
  subtractWork,
  workBetween,
  type SlaSettings,
} from '../shared/utils/sla'

const at = (iso: string) => Date.parse(iso)
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16)
const HOUR = 3_600_000
const nairobi = { timeZone: 'Africa/Nairobi', hours: SLA_DEFAULTS.hours }
const newYork = { timeZone: 'America/New_York', hours: SLA_DEFAULTS.hours }

describe('business hours', () => {
  it('count only while the team works, in its time zone', () => {
    // Friday 2026-12-18, 16:00 in Nairobi (UTC+3): an hour today, the rest on Monday.
    expect(iso(addWork(at('2026-12-18T13:00Z'), 3 * HOUR, nairobi))).toBe('2026-12-21T08:00')
    // A weekend counts for nothing.
    expect(iso(addWork(at('2026-12-19T10:00Z'), HOUR, nairobi))).toBe('2026-12-21T07:00')
    expect(workBetween(at('2026-12-18T13:00Z'), at('2026-12-21T08:00Z'), nairobi)).toBe(3 * HOUR)
    expect(workBetween(at('2026-12-21T08:00Z'), at('2026-12-18T13:00Z'), nairobi)).toBe(-3 * HOUR)
  })
  it('end exactly at closing time', () => {
    expect(iso(addWork(at('2026-12-21T06:00Z'), 8 * HOUR, nairobi))).toBe('2026-12-21T14:00')
  })
  it('follow the clocks when they change', () => {
    // US clocks went forward on Sunday 2026-03-08: Friday 16:00 is UTC-5, Monday 9:00 is UTC-4.
    expect(iso(addWork(at('2026-03-06T21:00Z'), 2 * HOUR, newYork))).toBe('2026-03-09T14:00')
    const night = { timeZone: 'America/New_York', hours: Array.from({ length: 7 }, () => ({ from: 0, to: 1440 })) }
    expect(workBetween(at('2026-03-08T05:00Z'), at('2026-03-09T04:00Z'), night)).toBe(23 * HOUR)
  })
  it('agree with each other over long stretches', () => {
    for (const calendar of [nairobi, newYork, null]) {
      for (let i = 0; i < 40; i++) {
        const from = at('2026-01-01T00:00Z') + i * 9.7 * HOUR
        const work = (1 + i * 3.3) * HOUR
        expect(Math.round(workBetween(from, addWork(from, work, calendar), calendar))).toBe(Math.round(work))
      }
    }
  })
  it('don’t loop for ever without a working day', () => {
    const never = { timeZone: 'UTC', hours: Array.from({ length: 7 }, () => null) }
    expect(addWork(0, HOUR, never)).toBe(HOUR)
  })
})

describe('a timer', () => {
  const start = at('2026-12-21T06:00Z')
  const clock = startClock(start, 5 * 60, nairobi)!

  it('warns with a fifth of the time left, then says it is late', () => {
    expect(iso(clock.dueAt)).toBe('2026-12-21T11:00')
    expect(iso(clock.warnAt)).toBe('2026-12-21T10:00')
    expect(nextNotice(clock)).toEqual({ at: clock.warnAt, told: 1 })
    expect(nextNotice({ ...clock, told: 1 })).toEqual({ at: clock.dueAt, told: 2 })
    expect(nextNotice({ ...clock, told: 2 })).toBeNull()
    expect(clockState(clock, false, start)).toBe('running')
    expect(clockState(clock, false, clock.warnAt)).toBe('soon')
    expect(clockState(clock, false, clock.dueAt)).toBe('late')
  })
  it('stands still while the customer is asked, and goes on where it was', () => {
    const paused = pauseClock(clock, start + 2 * HOUR)
    expect(nextNotice(paused)).toBeNull()
    expect(clockState(paused, false, clock.dueAt + 99 * HOUR)).toBe('paused')
    // Two hours were used; three are left from Wednesday 9:00.
    const resumed = resumeClock(paused, at('2026-12-22T20:00Z'), nairobi)
    expect(iso(resumed.dueAt)).toBe('2026-12-23T09:00')
  })
  it('stays late when it was late before the pause', () => {
    const paused = pauseClock({ ...clock, told: 2 }, clock.dueAt + HOUR)
    expect(clockState(paused, false, 0)).toBe('late')
    const resumed = resumeClock(paused, clock.dueAt + 9 * HOUR, nairobi)
    expect(resumed.dueAt).toBe(clock.dueAt)
    expect(nextNotice(resumed)).toBeNull()
  })
  it('is met or missed by the moment it was done', () => {
    expect(clockState(finishClock(clock, clock.dueAt), false, clock.dueAt + HOUR)).toBe('met')
    expect(clockState(finishClock(clock, clock.dueAt + 1), false, clock.dueAt + HOUR)).toBe('missed')
    expect(clockState(pauseClock(clock, clock.dueAt - 1), true, clock.dueAt + HOUR)).toBe('met')
    expect(finishClock(finishClock(clock, 5), 9).doneAt).toBe(5)
  })
  it('keeps the time used when the urgency changes', () => {
    const now = start + 2 * HOUR
    // From 5 hours to 3: two are used, one is left.
    expect(iso(retargetClock(clock, 180, now, nairobi, nairobi, start)!.dueAt)).toBe('2026-12-21T09:00')
    // To an hour: late at once.
    const late = retargetClock(clock, 60, now, nairobi, nairobi, start)!
    expect(clockState(late, false, now)).toBe('late')
    // More time: a warning that was sent may come again.
    expect(retargetClock({ ...clock, told: 1 }, 600, now, nairobi, null, start)!.told).toBe(0)
    expect(retargetClock(clock, null, now, nairobi, nairobi, start)).toBeNull()
    // No target before: time since the ticket was opened counts.
    expect(iso(retargetClock(null, 180, now, null, nairobi, start)!.dueAt)).toBe('2026-12-21T09:00')
    const done = finishClock(clock, now)
    expect(retargetClock(done, 60, now, nairobi, nairobi, start)).toBe(done)
  })
  it('has no clock without a target', () => {
    expect(startClock(start, null, nairobi)).toBeNull()
  })
})

describe('what people read', () => {
  it('uses two units at most', () => {
    expect(shortDuration(20_000)).toBe('1m')
    expect(shortDuration(200 * 60_000)).toBe('3h 20m')
    expect(shortDuration(2 * 24 * HOUR + 5 * 60_000)).toBe('2d')
    expect(shortDuration(-26 * HOUR)).toBe('1d 2h')
  })
  it('follows the time after the page was loaded', () => {
    const t = { timer: 'resolution', state: 'running', warnAt: 5, dueAt: 9, doneAt: null } as const
    expect(slaNow(t, 4).state).toBe('running')
    expect(slaNow(t, 5).state).toBe('soon')
    expect(slaNow(t, 9).state).toBe('late')
    expect(slaNow({ ...t, state: 'paused' }, 99).state).toBe('paused')
  })
  it('shows the timer that needs doing first', () => {
    const timer = (state: 'running' | 'met' | 'late' | 'paused', dueAt: number) =>
      ({ timer: 'resolution', state, warnAt: dueAt - 1, dueAt, doneAt: null }) as const
    expect(slaHeadline([timer('running', 9), timer('late', 3)])?.dueAt).toBe(3)
    expect(slaHeadline([timer('met', 1), timer('running', 9)])?.dueAt).toBe(9)
    expect(slaHeadline([timer('met', 1), timer('paused', 2)])).toBeNull()
  })
})

describe('a ticket’s timers', () => {
  const MINUTE = 60_000
  const settings = (patch: Partial<SlaSettings> = {}, targets: Partial<SlaSettings['targets']> = {}): SlaSettings => ({
    ...SLA_DEFAULTS,
    enabled: true,
    timeZone: 'UTC',
    ...patch,
    targets: { ...SLA_DEFAULTS.targets, ...targets },
  })
  const open = (s: SlaSettings, openedAt: number, urgency: 'Default' | 'Urgent' | 'Emergency' = 'Default') => {
    const { calendar, ...clocks } = startClocks({ urgency, openedAt }, s, null)
    return { clocks: { ...clocks, status: 'Open' as const }, calendar }
  }
  const ticket = (
    openedAt: number,
    status: 'Open' | 'Pending' | 'Resolved' | 'Closed',
    urgency = 'Default' as const,
  ) => ({
    urgency,
    status,
    openedAt,
  })

  it('keep the business hours they started with when the settings change', () => {
    const before = settings({}, { Default: { firstReply: null, resolution: 240, aroundTheClock: false } })
    const after = settings(
      { timeZone: 'Asia/Tokyo', hours: SLA_DEFAULTS.hours.map(() => ({ from: 0, to: 60 })) },
      { Default: { firstReply: null, resolution: 240, aroundTheClock: true } },
    )
    // Friday 14:00: due Monday 10:00. Pending at 16:00, with two working hours left.
    const opened = at('2026-12-18T14:00Z')
    const { clocks, calendar } = open(before, opened)
    expect(iso(clocks.resolution!.dueAt)).toBe('2026-12-21T10:00')
    const paused = moveClocks(clocks, ticket(opened, 'Pending'), after, calendar, at('2026-12-18T16:00Z'), false)
    const resumed = moveClocks(paused, ticket(opened, 'Open'), after, calendar, at('2026-12-21T09:00Z'), false)
    expect(iso(resumed.resolution!.dueAt)).toBe('2026-12-21T11:00')
  })
  it('keep counting day and night when that was the target’s choice', () => {
    const before = settings({}, { Default: { firstReply: null, resolution: 16 * 60, aroundTheClock: true } })
    const after = settings({}, { Default: { firstReply: null, resolution: 16 * 60, aroundTheClock: false } })
    const opened = at('2026-12-18T14:00Z')
    const { clocks, calendar } = open(before, opened)
    const paused = moveClocks(clocks, ticket(opened, 'Pending'), after, calendar, at('2026-12-18T17:30Z'), false)
    const resumed = moveClocks(paused, ticket(opened, 'Open'), after, calendar, at('2026-12-21T09:00Z'), false)
    // 12.5 hours were left; not late at once.
    expect(iso(resumed.resolution!.dueAt)).toBe('2026-12-21T21:30')
  })

  describe('when the urgency brings a target the ticket had none of', () => {
    const s = settings(
      {},
      {
        Default: { firstReply: null, resolution: null, aroundTheClock: false },
        Emergency: { firstReply: 30, resolution: 240, aroundTheClock: true },
      },
    )
    const opened = at('2026-12-21T09:00Z')
    const later = at('2026-12-23T09:00Z')
    const { clocks, calendar } = open(s, opened)
    const raise = (status: 'Open' | 'Pending' | 'Resolved', answered: boolean) =>
      moveClocks(
        { ...clocks, status },
        { ...ticket(opened, status), urgency: 'Emergency' },
        s,
        calendar,
        later,
        answered,
      )

    it('has no first reply timer once the team answered', () => {
      expect(needsAnswered(clocks, { urgency: 'Emergency' }, s)).toBe(true)
      expect(raise('Open', true).firstReply).toBeNull()
      expect(clockState(raise('Open', false).firstReply!, false, later)).toBe('late')
    })
    it('waits while the ticket is Pending', () => {
      const raised = raise('Pending', true)
      expect(raised.resolution!.pausedAt).toBe(later)
      expect(nextNotice(raised.resolution)).toBeNull()
    })
    it('starts nothing on a finished ticket', () => {
      const raised = raise('Resolved', false)
      expect([raised.firstReply, raised.resolution]).toEqual([null, null])
    })
  })

  it('keep the time used when the urgency goes up and back down', () => {
    const s = settings({}, { Emergency: { firstReply: 30, resolution: 240, aroundTheClock: true } })
    const opened = at('2026-12-21T09:00Z')
    const { clocks, calendar } = open(s, opened)
    expect(iso(clocks.firstReply!.dueAt)).toBe('2026-12-21T17:00')
    const t = opened + 5 * HOUR
    const up = moveClocks(clocks, { ...ticket(opened, 'Open'), urgency: 'Emergency' }, s, calendar, t, false)
    // Late by 4.5 hours, not just now.
    expect(iso(up.firstReply!.dueAt)).toBe('2026-12-21T09:30')
    const down = moveClocks(up, ticket(opened, 'Open'), s, calendar, t + MINUTE, false)
    expect(iso(down.firstReply!.dueAt)).toBe('2026-12-21T17:00')
  })
  it('go back in working time too', () => {
    // Monday 10:00 in Nairobi, three working hours back: Friday 15:00.
    expect(iso(subtractWork(at('2026-12-21T07:00Z'), 3 * HOUR, nairobi))).toBe('2026-12-18T12:00')
    for (let i = 0; i < 30; i++) {
      const from = at('2026-03-01T00:00Z') + i * 13.3 * HOUR
      const work = (1 + i * 2.1) * HOUR
      expect(Math.round(workBetween(subtractWork(from, work, newYork), from, newYork))).toBe(Math.round(work))
    }
  })

  it('count the team’s answer in a support chat before the ticket', () => {
    const s = settings()
    const opened = at('2026-12-21T09:00Z')
    const { firstReply } = startClocks({ urgency: 'Default', openedAt: opened }, s, opened - HOUR)
    expect(clockState(firstReply!, false, opened)).toBe('met')
  })
  it('take a reply after the ticket was closed as no later than the closing', () => {
    const clock = startClock(at('2026-12-21T09:00Z'), 60, null)!
    const answered = finishClock(pauseClock(clock, clock.dueAt - 1), clock.dueAt + 48 * HOUR)
    expect(answered.doneAt).toBe(clock.dueAt - 1)
    expect(clockState(answered, true, clock.dueAt + 48 * HOUR)).toBe('met')
  })

  it('follow their ticket while SLA timers are off, and start only while they are on', () => {
    const updated = { type: 'ticket.updated', actorType: 'user', data: {} }
    expect(slaEventAction(updated, false)).toBe('follow')
    expect(slaEventAction({ ...updated, type: 'ticket.created' }, false)).toBe('follow')
    expect(slaEventAction({ ...updated, type: 'ticket.created' }, true)).toBe('start')
    const reply = { type: 'ticket.comment.created', actorType: 'user', data: { authorIsInternal: true } }
    expect(slaEventAction(reply, false)).toBe('answer')
    expect(slaEventAction({ ...reply, actorType: 'automation' }, true)).toBeNull()
    expect(slaEventAction({ ...reply, data: { authorIsInternal: true, internal: true } }, true)).toBeNull()
    expect(slaEventAction({ ...reply, data: { authorIsInternal: false } }, true)).toBeNull()
  })
  it('tell nobody about a ticket closed while the news was on its way', () => {
    const s = settings()
    const opened = at('2026-12-21T09:00Z')
    const { clocks, calendar } = open(s, opened)
    // The event log missed that the team answered and resolved it; the job sees the ticket as it is.
    const now = opened + 9 * HOUR
    expect(dueNotices(clocks, now).news).not.toEqual([])
    const resolved = { ...ticket(opened, 'Resolved'), openedAt: opened }
    const current = moveClocks(clocks, resolved, s, calendar, opened + HOUR, true)
    expect(dueNotices(current, now).news).toEqual([])
  })
  it('only ever tell admins and members', () => {
    const staff = ['admin', 'member']
    expect(slaRecipients('member', staff)).toEqual(['member'])
    // Assigned, then made External; or an app's agent.
    expect(slaRecipients('former-member', staff)).toEqual(staff)
    expect(slaRecipients(null, staff)).toEqual(staff)
  })
  it('tell the rest when one way of telling fails', async () => {
    const ran: string[] = []
    const failures: string[] = []
    await runSeparately(
      {
        notify: async () => {
          throw new Error('mail down')
        },
        event: async () => {
          ran.push('event')
        },
      },
      (step) => failures.push(step),
    )
    expect([ran, failures]).toEqual([['event'], ['notify']])
  })
})
