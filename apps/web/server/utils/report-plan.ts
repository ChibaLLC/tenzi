import { z } from 'zod'
import {
  dayOf,
  fittingView,
  periodDays,
  plainAnswer,
  questionProblem,
  REPORT_GROUPS,
  REPORT_MAX_DAYS,
  REPORT_MEASURES,
  REPORT_VIEWS,
  reportPeriod,
  shiftDay,
  type ReportQuestion,
} from '../../shared/utils/reports'
import { TICKET_URGENCIES } from '../../shared/utils/constants'

/** From a question in someone's own words to questions Tenzi can count: what the model is told, and reading its answer. */

/** Without `to`, a period runs until today. */
export function periodProblem(from: string | undefined, to: string | undefined, today: string) {
  if (!from) return null
  if (from > (to ?? today)) return to ? '`from` is after `to`' : '`from` is in the future'
  return periodDays({ from, to: to ?? today }) > REPORT_MAX_DAYS ? `Ask about ${REPORT_MAX_DAYS} days at most` : null
}

export function questionPeriod(from: string | undefined, to: string | undefined, timeZone: string, now: number) {
  const last = to ?? dayOf(now, timeZone)
  const first = from ?? new Date(Date.parse(last) - 29 * 86_400_000).toISOString().slice(0, 10)
  return reportPeriod(first > last ? last : first, last, timeZone)
}

/**
 * Loose on purpose: a model's near miss is repaired in `readPlan`, not an error for the person who asked. A small model
 * fills it in from top to bottom, so what decides comes first: `view` last, once it knows how the answer is split.
 */
export const reportPlan = z.object({
  queries: z.array(
    z.object({
      about: z.enum(['tickets', 'chats']),
      measure: z.enum(REPORT_MEASURES),
      by: z.enum(REPORT_GROUPS).nullable(),
      from: z.string().nullable(),
      to: z.string().nullable(),
      urgency: z.enum(TICKET_URGENCIES).nullable(),
      label: z.string().nullable(),
      assignee: z.string().nullable(),
      company: z.string().nullable(),
      words: z.string().nullable(),
      view: z.enum(REPORT_VIEWS),
    }),
  ),
  reply: z.string().nullable(),
})

const example = (question: string, ...queries: Partial<z.output<typeof reportPlan>['queries'][number]>[]) =>
  `"${question}"\n${JSON.stringify({
    queries: queries.map((q) => ({
      about: 'tickets',
      measure: 'opened',
      by: null,
      from: null,
      to: null,
      urgency: null,
      label: null,
      assignee: null,
      company: null,
      words: null,
      ...q,
    })),
    reply: null,
  })}`

/** Small models are bad at dates: "this month" became the start of the last one. So they get them worked out. */
export function spokenPeriods(today: string) {
  const [year, month] = today.split('-').map(Number) as [number, number]
  const first = (months: number) => new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10)
  const monday = shiftDay(today, -((new Date(today).getUTCDay() + 6) % 7))
  return [
    `Yesterday is ${shiftDay(today, -1)}`,
    `this week ${monday} to ${today}`,
    `last week ${shiftDay(monday, -7)} to ${shiftDay(monday, -1)}`,
    `the week before that ${shiftDay(monday, -14)} to ${shiftDay(monday, -8)}`,
    `this month ${first(0)} to ${today}`,
    `last month ${first(-1)} to ${shiftDay(first(0), -1)}`,
    `the last three months ${first(-2)} to ${today}`,
    `this year ${year}-01-01 to ${today}.`,
  ].join(', ')
}

/** Measured with the default Workers AI model: without examples it reads about half of the questions wrongly. */
export function planRules(today: string, untrustedRule: string) {
  const weekday = new Date(today).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
  return [
    'You turn a support team’s question about their tickets and support chats into queries. You never see or guess the numbers.',
    untrustedRule,
    `Today is ${weekday} ${today}. Weeks start on Monday. ${spokenPeriods(today)}`,
    'about: tickets, or chats when the question says chats. Chats have only opened, open and first_reply, and no label, urgency or status.',
    'measure: opened (how many came in, what people ask about, when it is busy); resolved; open (open right now, and which have waited longest); first_reply (how fast the team replies); resolution (how long until solved); sla_met (percent of targets met).',
    'by: splits the answer. label (what it is about), assignee (who), hour or weekday (when it is busy), day, week or month (change over time), urgency, status, company. null for one number or a list.',
    'from and to: days as YYYY-MM-DD, both included; null for the last 30 days.',
    'Filters are null unless the question names them. label, assignee and company are exact names from the lists, or "none" for tickets without one. urgency is Default (what people call normal), Urgent or Emergency. words must all be in the ticket’s title.',
    'view: number (by is null), bars (a few groups), line (by is day, week or month), table (many groups), tickets (a list of them, by is null).',
    'Use one query, or two to compare periods. To compare labels, people or companies with each other, use one query split by them, without a filter. Only an overview has more, six at most, each different.',
    'If these can’t answer the question, leave queries empty and say in reply, in one friendly sentence, what you can help with instead. Otherwise reply is null.',
    'Examples:',
    example('How fast did Jo answer Refunds tickets today?', {
      measure: 'first_reply',
      from: today,
      to: today,
      label: 'Refunds',
      assignee: 'Jo',
      view: 'number',
    }),
    example('What is still waiting?', { measure: 'open', view: 'tickets' }),
    example('Any tickets about passwords?', { words: 'password', view: 'tickets' }),
    example('What time of day do chats start?', { about: 'chats', by: 'hour', view: 'bars' }),
    example('Do we solve things faster than before?', { measure: 'resolution', by: 'week', view: 'line' }),
    example('Refunds or Deliveries, which came in more?', { by: 'label', view: 'bars' }),
    example(
      'How are things going?',
      { view: 'number' },
      { measure: 'first_reply', view: 'number' },
      { by: 'week', view: 'line' },
      { by: 'label', view: 'bars' },
    ),
  ].join('\n')
}

const MAX_BLOCKS = 6

/** Up to six questions Tenzi can answer, and how to draw each. Repairs what small models often get wrong. */
export function readPlan(
  value: z.output<typeof reportPlan>,
  context: { asked: string; labels: string[]; timeZone: string; now: number },
) {
  const today = dayOf(context.now, context.timeZone)
  const isDay = (day: string | null) => (day && z.iso.date().safeParse(day).success ? day : undefined)
  const asked = context.asked.toLowerCase()
  const text = (s: string | null) => s?.trim().slice(0, 100) || null
  // A query for every label and every person, when nobody named one: they were meant as one question.
  const listing = value.queries.length > MAX_BLOCKS
  const named = (s: string | null) =>
    s &&
    listing &&
    !s
      .toLowerCase()
      .split(/\s+/)
      .some((word) => asked.includes(word))
      ? null
      : s

  const seen = new Set<string>()
  const read = value.queries.flatMap(({ view, ...q }) => {
    const from = isDay(q.from)
    const until = isDay(q.to)
    const to = until && until > today ? today : until
    let label = named(text(q.label))
    let words = text(q.words)
    // Not one of the labels, so it's what the tickets are about.
    if (label && ![...context.labels, 'none'].some((l) => l.toLowerCase() === label!.toLowerCase())) {
      words ??= label
      label = null
    }
    const question: ReportQuestion = {
      about: q.about,
      measure: q.measure,
      by: view === 'tickets' ? null : q.by,
      urgency: q.urgency,
      label,
      assignee: named(text(q.assignee)),
      company: named(text(q.company)),
      words,
    }
    if (questionProblem(question) || periodProblem(from, to, today)) return []
    const key = JSON.stringify([question, from, to])
    if (seen.has(key)) return []
    seen.add(key)
    return [
      {
        view: fittingView(view, question.by),
        question,
        period: questionPeriod(from, to, context.timeZone, context.now),
      },
    ]
  })
  return read.slice(0, MAX_BLOCKS)
}

/**
 * The topics AI found, with the tickets that are really there, each in the first topic it was put in. Largest first. A
 * headline used twice is wrong at least once, so the second topic is named after its most common title.
 */
export function readTopics<T extends { id: number; title: string }>(
  topics: { headline: string; tickets: number[] }[],
  read: T[],
) {
  const taken = new Set<number>()
  const named = new Set<string>()
  return topics
    .flatMap(({ headline, tickets }) => {
      const mine = [...new Set(tickets)].filter((n) => read[n - 1] && !taken.has(n))
      if (mine.length < 2) return []
      for (const n of mine) taken.add(n)
      const found = mine.map((n) => ({ id: read[n - 1]!.id, title: read[n - 1]!.title }))
      let text = plainAnswer(headline).slice(0, 120)
      if (!text || named.has(text.toLowerCase())) text = mostCommon(found.map((t) => t.title))
      named.add(text.toLowerCase())
      return [{ headline: text, tickets: found }]
    })
    .sort((a, b) => b.tickets.length - a.tickets.length)
    .slice(0, 4)
}

function mostCommon(titles: string[]) {
  const times = new Map<string, number>()
  for (const t of titles) times.set(t, (times.get(t) ?? 0) + 1)
  return [...times].reduce((top, t) => (t[1] > top[1] ? t : top))[0]
}
