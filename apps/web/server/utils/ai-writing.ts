import type { H3Event } from 'h3'
import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from 'hub:db'

/**
 * Summaries and writing help for the team (rfcs/0002-ai.md, phase 2). Only on request, never sent by themselves.
 * A draft for a public reply never sees internal notes or unpublished articles; summaries are for the team and may.
 */

/** The thread as plain text, newest kept when it's long. */
export async function threadText(ticket: typeof schema.tickets.$inferSelect, includeNotes: boolean) {
  const comments = await db.select().from(schema.comments).where(eq(schema.comments.ticketId, ticket.id)).orderBy(asc(schema.comments.createdAt), asc(schema.comments.id))
  const visible = includeNotes ? comments : visibleComments(comments)
  const people = await namesFor(visible.map((c) => c.authorId))
  const lines = visible
    .map((c) => `${c.authorId ? (people.get(c.authorId) ?? 'Someone') : 'Someone'}${c.internal ? ' (internal note)' : ''}: ${c.body}`)
  let thread = lines.join('\n\n')
  if (thread.length > AI_INPUT_LIMIT) thread = `[…earlier messages left out]\n${thread.slice(-AI_INPUT_LIMIT)}`
  // What the person who asked for help wrote last: a draft answers that.
  const latest = visible.findLast((c) => !c.internal && c.authorId && c.authorId === ticket.creatorId)?.body ?? ''
  return { thread, latest }
}

/** Hash the actual model input so edits and removed comments invalidate earlier summaries too. */
export async function summarySource(ticket: typeof schema.tickets.$inferSelect) {
  const { thread } = await threadText(ticket, true)
  const text = `Title: ${ticketTitle(ticket)}\nStatus: ${ticket.status}, urgency ${ticket.urgency}\n\n${ticket.info}\n\n--- Replies and notes ---\n${thread || '(none yet)'}`
  return { text, sourceKey: await sha256(text) }
}

/** A ticket's summary, from the cache while the thread hasn't changed. */
export async function summarise(event: H3Event, user: { id: string }, ticket: typeof schema.tickets.$inferSelect, refresh: boolean) {
  const config = await requireAiFeature(event, 'summaries')
  const { text, sourceKey } = await summarySource(ticket)
  const cached = await db.query.aiSummaries.findFirst({ where: eq(schema.aiSummaries.ticketId, ticket.id) })
  if (cached && cached.sourceKey === sourceKey && !refresh) return { body: cached.body, createdAt: cached.createdAt, cached: true }
  await checkAiBudget(config, user.id, event)
  const answer = await askModel(event, config, {
    system: [
      'You summarise support tickets for the support team.',
      UNTRUSTED_RULE,
      'Write at most 120 words of Markdown: one line on what the person needs, then short bullets for what has been tried or agreed, and what is still open or the next step. Mention internal notes as such. No greeting, no headings.',
    ].join('\n'),
    prompt: untrusted('ticket', text),
    maxTokens: 400,
  }).catch(async (error) => {
    await recordAiUsage({ feature: 'summary', model: config.model, userId: user.id, subject: { type: 'ticket', id: ticket.id }, ok: false })
    throw createError({ status: 502, message: `The AI provider didn’t answer: ${error instanceof Error ? error.message : String(error)}` })
  })
  await recordAiUsage({ feature: 'summary', model: answer.model, inputTokens: answer.inputTokens, outputTokens: answer.outputTokens, userId: user.id, subject: { type: 'ticket', id: ticket.id } })
  const row = { ticketId: ticket.id, sourceKey, body: answer.value, model: answer.model, createdAt: new Date() }
  await db.insert(schema.aiSummaries).values(row).onConflictDoUpdate({ target: schema.aiSummaries.ticketId, set: row })
  return { body: answer.value, createdAt: row.createdAt, cached: false }
}

export const WRITING_MODES = ['draft', 'clarify', 'handoff', 'improve', 'shorter', 'friendlier', 'formal', 'fix'] as const
const MODE_INSTRUCTIONS: Record<(typeof WRITING_MODES)[number], string> = {
  draft: 'Draft the next message for the selected audience. Be helpful, specific and brief. Do not promise anything the thread does not support or invent facts.',
  clarify: 'Ask the customer for up to three specific details needed to move this case forward. Skip answered questions. Never ask for passwords, access tokens or payment details. If nothing is missing, suggest the next step instead.',
  handoff: 'Prepare a concise handoff for the next teammate. Use the headings Issue, Tried, and Next step. Include relevant evidence and blockers. Distinguish known facts from hypotheses. Do not invent owners, actions or deadlines.',
  improve: 'Improve this text: clearer and better organised, same meaning and language, same length or shorter.',
  shorter: 'Make this text shorter while keeping everything important.',
  friendlier: 'Make this text warmer and friendlier, keeping it professional and the same meaning.',
  formal: 'Make this text more formal and polished, same meaning.',
  fix: 'Fix spelling, grammar and punctuation only. Change nothing else.',
}

/**
 * A message to a customer (or a note) that someone asked the assistant for. The writer is a separate call that never
 * gets what the assistant read: for a customer, only what they can see already and published articles.
 */
export async function draftMessage(
  event: H3Event,
  config: AiConfig,
  user: { name: string },
  input: { title: string; info: string; thread: string; latest: string; internal: boolean; asked: string[]; customer: string },
) {
  const articles = await articlesForDraft(db, [input.title, input.latest, input.info], input.internal, (path) => publicUrl(event, path))
  const answer = await askModel(event, config, {
    system: [
      `You help ${user.name}, on a support team, write ${input.internal ? 'an internal note for colleagues' : 'a reply to the person who asked for help'}.`,
      UNTRUSTED_RULE,
      `Your teammate says what to write. Say that, all of it, and add nothing: no advice, steps, causes, dates or promises of your own. A few sentences at most, without To, From or Subject lines. ${input.internal ? 'Write to colleagues.' : `Write to the customer, ${input.customer}: friendly, specific and brief. The others in the thread are your colleagues. Never mention that someone asked you to write.`}`,
      ...(articles.rule ? [`${articles.rule} Only use one when your teammate asks for an explanation or instructions.`] : []),
      'Answer with the text only, in Markdown, in the language of the thread. No preamble, no quotes around it, no placeholders.',
    ].join('\n'),
    prompt: [
      untrusted('thread', `Title: ${input.title}\n\n${input.info}\n\n--- Messages ---\n${input.thread || '(none yet)'}`),
      ...articles.texts.map((text) => untrusted('article', text)),
      ...(input.asked.length > 1 ? [`Earlier, your teammate said:\n${input.asked.slice(0, -1).join('\n')}`] : []),
      `Your teammate says now: ${input.asked.at(-1)}\n\nWrite the ${input.internal ? 'note' : 'reply'}.`,
    ].join('\n\n'),
    maxTokens: 800,
  })
  return { answer, articles: articles.shown }
}

export const writingBody = z
  .object({
    mode: z.enum(WRITING_MODES),
    ticketId: z.number().int().positive().optional(),
    text: z.string().max(10_000).optional(),
    /** Writing an internal note (may use internal notes) or a reply the reporter sees (may not). */
    internal: z.boolean().default(false),
  })
  .refine((v) => (['draft', 'clarify', 'handoff'].includes(v.mode) ? !!v.ticketId : !!v.text?.trim()), { message: 'Choose a ticket for drafts or enter text to rewrite' })
  .refine((v) => v.mode !== 'handoff' || v.internal, { message: 'A handoff must be an internal note' })
  .refine((v) => v.mode !== 'clarify' || !v.internal, { message: 'Ask for details in a customer reply' })

export async function write(event: H3Event, user: PublicUser, input: z.output<typeof writingBody>) {
  const config = await requireAiFeature(event, 'writing')
  let context = ''
  let articles: ArticleReference | null = null
  if (input.ticketId) {
    const ticket = await loadTicketFor(user, input.ticketId)
    const { thread, latest } = await threadText(ticket, input.internal)
    context = untrusted('ticket', `Title: ${ticketTitle(ticket)}\n\n${ticket.info}\n\n--- Replies${input.internal ? ' and notes' : ''} ---\n${thread || '(none yet)'}`)
    if (input.mode === 'draft') {
      articles = await articlesForDraft(db, [ticketTitle(ticket), latest, ticket.info], input.internal, (path) => publicUrl(event, path))
    }
  }
  await checkAiBudget(config, user.id, event)
  const answer = await askModel(event, config, {
    system: [
      `You help ${user.name}, on a support team, write ${input.internal ? 'an internal note for colleagues' : 'a reply to the person who asked for help'}.`,
      UNTRUSTED_RULE,
      MODE_INSTRUCTIONS[input.mode],
      ...(articles?.rule ? [articles.rule] : []),
      'Answer with the text only, in Markdown, in the language of the conversation. No preamble, no quotes around it.',
    ].join('\n'),
    prompt: [context, ...(articles?.texts ?? []).map((text) => untrusted('article', text)), input.text?.trim() ? untrusted('draft', input.text) : ''].filter(Boolean).join('\n\n'),
    maxTokens: 800,
  }).catch(async (error) => {
    await recordAiUsage({ feature: 'writing', model: config.model, userId: user.id, ok: false })
    throw createError({ status: 502, message: `The AI provider didn’t answer: ${error instanceof Error ? error.message : String(error)}` })
  })
  await recordAiUsage({ feature: 'writing', model: answer.model, inputTokens: answer.inputTokens, outputTokens: answer.outputTokens, userId: user.id, subject: input.ticketId ? { type: 'ticket', id: input.ticketId } : undefined })
  return { text: answer.value, articles: articles?.shown ?? [] }
}
