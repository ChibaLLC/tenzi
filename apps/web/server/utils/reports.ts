import type { H3Event } from 'h3'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from 'hub:db'

/**
 * Reports, and the AI that reads them. The model never touches the database: it picks from the questions Tenzi can
 * answer (shared/utils/reports.ts), Tenzi counts, and the model puts the numbers into words. The numbers themselves are
 * sent along with every answer, so people can check it.
 */
export const reportTimeZone = z
  .string()
  .max(64)
  .refine(isTimeZone, 'Unknown time zone')
  .default('UTC')
  .describe('Where days start and end, such as Africa/Nairobi')

export async function loadReport(days: number, timeZone: string) {
  const now = Date.now()
  const period = lastDays(days, timeZone, now)
  const { tickets, chats, partial } = await reportFacts(db, period, now)
  return { report: buildReport(tickets, chats, period, partial), tickets, period }
}

export function periodProblem(from?: string, to?: string) {
  if (!from || !to) return null
  if (from > to) return '`from` is after `to`'
  return periodDays({ from, to }) > REPORT_MAX_DAYS ? `Ask about ${REPORT_MAX_DAYS} days at most` : null
}

export function questionPeriod(from: string | undefined, to: string | undefined, timeZone: string, now: number) {
  const last = to ?? dayOf(now, timeZone)
  const first = from ?? new Date(Date.parse(last) - 29 * 86_400_000).toISOString().slice(0, 10)
  return reportPeriod(first > last ? last : first, last, timeZone)
}

// --- AI ----------------------------------------------------------------------------------------------------------------

const TITLES_READ = 80
const change = (c: Compared, unit: ReportAnswer['unit']) =>
  `${reportValue(c.now, unit)} (before: ${reportValue(c.before, unit)})`
/** The report as a model reads it. */
export function reportText(r: ReportDTO) {
  return [
    `Period: ${r.from} to ${r.to}, ${r.days} days. "Before" is the ${r.days} days before that.`,
    `Tickets opened: ${change(r.opened, 'count')}`,
    `Tickets resolved: ${change(r.resolved, 'count')}`,
    `Median time to first reply: ${change(r.firstReply, 'minutes')}`,
    `Median time to resolve: ${change(r.resolution, 'minutes')}`,
    r.sla ? `SLA targets met: ${r.sla.met} of ${r.sla.total}` : '',
    `Open now: ${r.open.total}, of which unassigned: ${r.open.unassigned}`,
    `Support chats started: ${change(r.chats.started, 'count')}; median first reply: ${change(r.chats.firstReply, 'minutes')}`,
    `By label: ${r.labels.map((l) => `${l.name} ${l.now} (before: ${l.before})`).join('; ') || 'no labels'}`,
    `By ${r.trendBy}, opened/resolved: ${r.trend.map((d) => `${d.day} ${d.opened}/${d.resolved}`).join('; ')}`,
  ]
    .filter(Boolean)
    .join('\n')
}

const insightsAnswer = z.object({ insights: z.array(z.object({ headline: z.string(), detail: z.string() })) })

async function counted<T>(
  event: H3Event,
  config: AiConfig,
  userId: string,
  ask: () => Promise<{ value: T; calls: { inputTokens: number; outputTokens: number }[] }>,
) {
  try {
    const { value, calls } = await ask()
    const total = (key: 'inputTokens' | 'outputTokens') => calls.reduce((sum, call) => sum + call[key], 0)
    await recordAiUsage({
      feature: 'insights',
      model: config.model,
      inputTokens: total('inputTokens'),
      outputTokens: total('outputTokens'),
      userId,
    })
    return value
  } catch (error) {
    await recordAiUsage({ feature: 'insights', model: config.model, userId, ok: false })
    useLogger('ai').warn('A report question failed', { error: error instanceof Error ? error.message : String(error) })
    throw createError({ status: 502, message: 'The AI provider didn’t answer. Try again in a moment.' })
  }
}

export async function reportInsights(event: H3Event, user: { id: string }, days: number, timeZone: string) {
  const config = await requireAiFeature(event, 'insights')
  await checkAiBudget(config, user.id, event)
  const { report, tickets, period } = await loadReport(days, timeZone)
  const titles = tickets.filter((t) => t.createdAt >= period.start && t.createdAt < period.end).slice(0, TITLES_READ)
  if (!titles.length && !report.chats.started.now) return { insights: [] }
  return counted(event, config, user.id, async () => {
    const answer = await askModel(event, config, {
      system: [
        'You read a support team’s report and tell them what is worth knowing.',
        UNTRUSTED_RULE,
        'Give two to four insights, the most useful first. Look for what people keep asking about (from the titles), what changed, and where tickets wait. Skip what is ordinary, and never pad.',
        'Each has a headline of at most eight words and a detail of one or two short sentences with the numbers it rests on. Plain text, sentence case, calm: no exclamation marks, no blame, no advice to work harder.',
        'Use only the numbers given. With few tickets, say that it is early to tell. Never compare people.',
      ].join('\n'),
      prompt: [
        untrusted('report', reportText(report)),
        untrusted(
          'titles',
          titles.map((t) => `- ${t.title}${t.labels.length ? ` [${t.labels.join(', ')}]` : ''}`).join('\n'),
        ),
      ].join('\n\n'),
      maxTokens: 900,
      schema: insightsAnswer,
    })
    const insights = answer.value.insights
      .slice(0, 4)
      .map((i) => ({ headline: plainAnswer(i.headline).slice(0, 120), detail: plainAnswer(i.detail).slice(0, 500) }))
    return { value: { insights }, calls: [answer] }
  })
}

export const askReportBody = z.object({
  question: z.string().trim().min(1, 'Ask a question').max(500, 'Keep it under 500 characters'),
  /** What was said before, oldest first. */
  history: z
    .array(z.object({ question: z.string().max(500), answer: z.string().max(4000) }))
    .max(6)
    .default([]),
  timeZone: reportTimeZone,
})

/** Loose on purpose: a model's near miss is repaired in `readPlan`, not an error for the person who asked. */
const plan = z.object({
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
    }),
  ),
  reply: z.string().nullable(),
})

/** Up to three questions Tenzi can answer. Ones it can't, or with impossible days, are left out. */
export function readPlan(value: z.output<typeof plan>, timeZone: string, now: number) {
  const isDay = (day: string | null) => (day && z.iso.date().safeParse(day).success ? day : undefined)
  return value.queries.slice(0, 3).flatMap(({ from, to, ...q }) => {
    const text = (s: string | null) => s?.trim().slice(0, 100) || null
    const question: ReportQuestion = {
      ...q,
      label: text(q.label),
      assignee: text(q.assignee),
      company: text(q.company),
      words: text(q.words),
    }
    if (questionProblem(question) || periodProblem(isDay(from), isDay(to))) return []
    return [{ question, period: questionPeriod(isDay(from), isDay(to), timeZone, now) }]
  })
}

export async function askReport(
  event: H3Event,
  user: { id: string },
  input: z.output<typeof askReportBody>,
): Promise<{ text: string; answers: ReportAnswer[] }> {
  const config = await requireAiFeature(event, 'insights')
  await checkAiBudget(config, user.id, event)
  const now = Date.now()
  const today = dayOf(now, input.timeZone)
  const [labels, team] = await Promise.all([
    db.select({ name: schema.labels.name }).from(schema.labels).orderBy(asc(schema.labels.name)).limit(100),
    db
      .select({ name: sql<string>`coalesce(${schema.users.displayName}, ${schema.users.name})` })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.isGuest, false),
          inArray(schema.users.role, [...STAFF_ROLES]),
          isNull(schema.users.suspendedAt),
        ),
      )
      .orderBy(asc(schema.users.name))
      .limit(100),
  ])
  const said = input.history.map((h) => `Question: ${h.question}\nAnswer: ${h.answer}`).join('\n\n')
  return counted(event, config, user.id, async () => {
    const planned = await askModel(event, config, {
      system: [
        'You turn a support team’s question about their tickets and support chats into queries. You never see or guess the numbers.',
        UNTRUSTED_RULE,
        `Today is ${new Date(today).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })} ${today}. Weeks start on Monday.`,
        'measure: opened or resolved (how many); open (how many are open right now, and which have waited longest); first_reply or resolution (median time); sla_met (percent of targets met).',
        'by: splits the answer; null for one number. from and to: days as YYYY-MM-DD, both included; null for the last 30 days.',
        'Filters are null unless asked for. label, assignee and company are exact names, or "none" for tickets without one. urgency Default is what people call normal. words must all be in the ticket’s title: use one or two.',
        'Chats have only opened, open and first_reply, and no label, urgency or status.',
        'To compare two periods, use two queries. Use at most three, and no more than the question needs.',
        'If these can’t answer the question, leave queries empty and say in reply, in one or two friendly sentences, what you can help with instead. Otherwise reply is null.',
      ].join('\n'),
      prompt: [
        untrusted('labels', labels.map((l) => l.name).join('\n')),
        untrusted('team', team.map((p) => p.name).join('\n')),
        said ? untrusted('conversation', said) : '',
        `Question: ${input.question}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      maxTokens: 700,
      schema: plan,
    })
    const queries = readPlan(planned.value, input.timeZone, now)
    if (!queries.length) {
      const text =
        plainAnswer(planned.value.reply ?? '') ||
        'I can’t work that out from tickets and chats. Try asking how many, how fast, by whom or about what.'
      return { value: { text, answers: [] }, calls: [planned] }
    }

    const answers: ReportAnswer[] = []
    for (const { question, period } of queries) {
      const { tickets, chats } = await reportFacts(db, period, now)
      answers.push(answerQuestion(tickets, chats, question, period, now))
    }
    const written = await askModel(event, config, {
      system: [
        'You answer a support team’s question from the results given. The person sees the same results under your answer.',
        UNTRUSTED_RULE,
        'Start with the answer itself, in one to three short sentences, in the language of the question. Use only the numbers in the results, as they are written there. Say when there is too little to go on. Don’t repeat the whole table, don’t judge people, and don’t mention queries, results or tags. Plain text or simple Markdown, no headings, no links.',
      ].join('\n'),
      prompt: [
        said ? untrusted('conversation', said) : '',
        untrusted('results', answers.map(answerText).join('\n\n')),
        `Question: ${input.question}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      maxTokens: 500,
    })
    return { value: { text: plainAnswer(written.value), answers }, calls: [planned, written] }
  })
}

function answerText(a: ReportAnswer) {
  const kind = a.unit === 'minutes' ? 'median ' : ''
  return [
    `${a.title}, ${a.from} to ${a.to}`,
    `Total: ${kind}${reportValue(a.total, a.unit)}, from ${a.sample}`,
    ...a.rows.map(
      (r) => `- ${r.name}: ${reportValue(r.value, a.unit)}${a.unit === 'count' ? '' : ` (from ${r.sample})`}`,
    ),
    a.examples.length
      ? `Some of them:\n${a.examples.map((e) => `- ${e.title}${e.value === null ? '' : `: ${spokenMinutes(e.value)}`}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}
