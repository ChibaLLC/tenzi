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
  workBetween,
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
