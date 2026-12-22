import { z } from 'zod'
import { db } from 'hub:db'

const day = z.iso.date()
const name = z.string().trim().min(1).max(100).optional()
export const query = z.object({
  about: z.enum(['tickets', 'chats']).default('tickets'),
  measure: z
    .enum(REPORT_MEASURES)
    .describe(
      '`opened`, `resolved`: how many. `open`: how many are open now, whatever the days. `first_reply`, `resolution`: median minutes. `sla_met`: percent of SLA targets met. Chats have only `opened`, `open` and `first_reply`',
    ),
  by: z.enum(REPORT_GROUPS).optional().describe('What to split it by'),
  from: day.optional().describe('First day, YYYY-MM-DD. By default 29 days before `to`'),
  to: day.optional().describe('Last day, YYYY-MM-DD. By default today'),
  urgency: z.enum(TICKET_URGENCIES).optional().describe('`Default` is shown as Normal'),
  label: name.describe('A label’s name, or `none`'),
  assignee: name.describe('A teammate’s name, or `none` for unassigned'),
  company: name.describe('A company’s name, or `none`'),
  words: name.describe('Words that are all in the title'),
  timeZone: reportTimeZone,
})

/** One question about the numbers, for the API and connected assistants. The team only. */
export default defineEventHandler(async (event) => {
  await requireInternal(event)
  const { from, to, timeZone, ...input } = await getValidatedQuery(event, query.parse)
  const question: ReportQuestion = {
    about: input.about,
    measure: input.measure,
    by: input.by ?? null,
    urgency: input.urgency ?? null,
    label: input.label ?? null,
    assignee: input.assignee ?? null,
    company: input.company ?? null,
    words: input.words ?? null,
  }
  const problem = questionProblem(question) ?? periodProblem(from, to, dayOf(Date.now(), timeZone))
  if (problem) throw createError({ status: 400, message: problem })
  const period = questionPeriod(from, to, timeZone, Date.now())
  const { tickets, chats, partial } = await reportFacts(db, period)
  return { ...answerQuestion(tickets, chats, question, period, Date.now()), partial }
})
