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

// --- AI ----------------------------------------------------------------------------------------------------------------

const TITLES_READ = 80
const insightsAnswer = z.object({
  topics: z.array(z.object({ tickets: z.array(z.number()), headline: z.string() })),
})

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

/** What people keep asking about. AI only groups the titles; which tickets are in a topic is there for people to check. */
export async function reportInsights(event: H3Event, user: { id: string }, days: number, timeZone: string) {
  const config = await requireAiFeature(event, 'insights')
  await checkAiBudget(config, user.id, event)
  const now = Date.now()
  const period = lastDays(days, timeZone, now)
  const { tickets } = await reportFacts(db, period, now)
  const read = tickets.filter((t) => t.createdAt >= period.start && t.createdAt < period.end).slice(0, TITLES_READ)
  if (read.length < 2) return { read: read.length, insights: [] }
  return counted(event, config, user.id, async () => {
    const answer = await askModel(event, config, {
      system: [
        'You group a support team’s tickets by what people need, so the team sees what keeps coming back.',
        UNTRUSTED_RULE,
        'Find up to six topics that two or more tickets share. Be specific: "Invoices without a VAT number", not "Billing". Put a ticket in one topic only, and leave out the ones that fit none.',
        'tickets has the numbers of a topic’s tickets. headline then says what those tickets share, in at most eight words, with the spelling and capitals of the titles, without numbers or advice. Every headline is different.',
      ].join('\n'),
      prompt: untrusted('tickets', read.map((t, i) => `${i + 1}. ${t.title}`).join('\n')),
      maxTokens: 1200,
      schema: insightsAnswer,
    })
    return { value: { read: read.length, insights: readTopics(answer.value.topics, read) }, calls: [answer] }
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

export async function askReport(
  event: H3Event,
  user: { id: string },
  input: z.output<typeof askReportBody>,
): Promise<{ text: string; blocks: ReportBlock[] }> {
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
      system: planRules(today, UNTRUSTED_RULE),
      prompt: [
        untrusted('labels', labels.map((l) => l.name).join('\n')),
        untrusted('team', team.map((p) => p.name).join('\n')),
        said ? untrusted('conversation', said) : '',
        `Question: ${input.question}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      maxTokens: 1200,
      schema: reportPlan,
    })
    const queries = readPlan(planned.value, {
      asked: [input.question, ...input.history.map((h) => h.question)].join(' '),
      labels: labels.map((l) => l.name),
      timeZone: input.timeZone,
      now,
    })
    if (!queries.length) {
      const text =
        plainAnswer(planned.value.reply ?? '') ||
        'I can’t work that out from tickets and chats. Try asking how many, how fast, by whom or about what.'
      return { value: { text, blocks: [] }, calls: [planned] }
    }

    const blocks: ReportBlock[] = []
    for (const { view, question, period } of queries) {
      const { tickets, chats } = await reportFacts(db, period, now)
      blocks.push({ view, answer: answerQuestion(tickets, chats, question, period, now) })
    }
    return { value: { text: sayAnswer(blocks), blocks: withSomething(blocks) }, calls: [planned] }
  })
}

/** An overview without its empty parts; everything when all of them are. */
function withSomething(blocks: ReportBlock[]) {
  const some = blocks.filter((b) => b.answer.sample)
  return some.length ? some : blocks
}
