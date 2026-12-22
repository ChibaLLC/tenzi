import type { H3Event } from 'h3'
import { z } from 'zod'

/**
 * The assistant (rfcs/0012-answers-as-interfaces.md). It looks things up through Tenzi's own endpoints with the
 * request's own session, so it can see what the person asking can see and nothing else. It has no way to change
 * anything: a change is a card on the page, sent by the person (shared/types/assistant.ts).
 */
export const assistantBody = z.object({
  question: z.string().trim().min(1, 'Ask a question').max(2000, 'Keep it under 2,000 characters'),
  /** What was said before, oldest first. The page keeps it; nothing is stored. */
  history: z
    .array(z.object({ question: z.string().max(2000), answer: z.string().max(6000), memory: z.string().max(4000) }))
    .max(6)
    .default([]),
  timeZone: reportTimeZone,
})
type Input = z.output<typeof assistantBody>

const MAX_STEPS = 6
const SHOWN = 8
const day = (at: string | number | Date | null) => (at ? new Date(at).toISOString().slice(0, 10) : '')
const snippet = (text: string, max = 100) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** Checks that this person may ask now, and gives the function that answers. */
export async function startAssistant(event: H3Event, user: PublicUser, input: Input) {
  const config = await aiConfig(event)
  const on = config.enabled && !config.problem
  const full = on && config.features.assistant
  if (!full && !(on && config.features.insights)) await requireAiFeature(event, 'assistant')
  await checkAiBudget(config, user.id, event)
  const feature = full ? ('assistant' as const) : ('insights' as const)

  return async (say: (text: string) => void, wanted: () => boolean): Promise<AssistantReply | null> => {
    const used = { inputTokens: 0, outputTokens: 0 }
    const count = (calls: { inputTokens: number; outputTokens: number }[]) => {
      for (const call of calls) {
        used.inputTokens += call.inputTokens
        used.outputTokens += call.outputTokens
      }
    }
    try {
      const reply = full
        ? await assist({ event, config, user, input, say, wanted, count })
        : await onlyCount(event, config, input, say, count)
      await recordAiUsage({ feature, model: config.model, ...used, userId: user.id })
      return reply
    } catch (error) {
      await recordAiUsage({ feature, model: config.model, ...used, userId: user.id, ok: false })
      useLogger('ai').warn('The assistant couldn’t answer', {
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }
}

export function assistantProblem(error: unknown) {
  const { statusCode, message } = error as { statusCode?: number; message?: string }
  // Tenzi's own refusals say what to do; anything else is the provider's, and only for the log.
  return statusCode && statusCode < 500 && message ? message : 'The AI provider didn’t answer. Try again in a moment.'
}

const plainReply = (text: string): AssistantReply => ({ text, blocks: [], sources: [], action: null, memory: '' })

/** With only Report insights on: numbers, nothing else. */
async function onlyCount(
  event: H3Event,
  config: AiConfig,
  input: Input,
  say: (text: string) => void,
  count: (calls: { inputTokens: number; outputTokens: number }[]) => void,
) {
  say('Counting')
  const { text, blocks, calls } = await countFor(event, config, reportQuestion(input))
  count(calls)
  return { ...plainReply(text), blocks, memory: blocks.map((b) => b.answer.title).join('\n') }
}

const reportQuestion = (input: Input) => ({
  question: input.question.slice(0, 500),
  history: input.history.map((h) => ({
    question: h.question.slice(0, 500),
    answer: `${h.answer}\n${h.memory}`.slice(0, 1000),
  })),
  timeZone: input.timeZone,
})

/** Asks one of Tenzi's own endpoints in-process, as the person whose request this is. Null when it isn't there for them. */
async function look<T>(event: H3Event, path: string, query: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) if (value !== undefined) search.set(name, String(value))
  const cf = event.context.cloudflare as { context?: { waitUntil(p: Promise<unknown>): void } } | undefined
  const site = new URL(siteOrigin(event))
  const response = await useNitroApp().localFetch(sitePath(`${path}${search.size ? `?${search}` : ''}`), {
    headers: {
      cookie: getRequestHeader(event, 'cookie') ?? '',
      // The desktop and mobile apps sign their requests with a token instead of a cookie.
      authorization: getRequestHeader(event, 'authorization') ?? '',
      host: site.host,
      'x-forwarded-proto': site.protocol.slice(0, -1),
    },
    context: {
      waitUntil: cf?.context ? (p: Promise<unknown>) => cf.context!.waitUntil(p) : undefined,
      _platform: { cloudflare: event.context.cloudflare },
    },
  } as RequestInit)
  if (response.status === 404) return null
  if (!response.ok) throw createError({ status: 500, message: `Looking up ${path} answered ${response.status}` })
  return (await response.json()) as T
}

interface Asking {
  event: H3Event
  config: AiConfig
  user: PublicUser
  input: Input
  say: (text: string) => void
  wanted: () => boolean
  count: (calls: { inputTokens: number; outputTokens: number }[]) => void
}
interface Subject {
  on: 'ticket' | 'chat'
  id: number
  title: string
  source: AssistantItem
}

async function assist({ event, config, user, input, say, wanted, count }: Asking): Promise<AssistantReply | null> {
  const [people, labels, projects] = await Promise.all([
    look<PublicUser[]>(event, '/api/members'),
    look<LabelDTO[]>(event, '/api/labels'),
    look<ProjectDTO[]>(event, '/api/projects'),
  ])
  const team = (people ?? []).filter((p) => !p.suspended)
  const canChange = isStaff(user)
  const today = dayOf(Date.now(), input.timeZone)
  /** The person's own words, which is all the writer gets to know about what they want. */
  const asked = [...input.history.map((h) => h.question).slice(-2), input.question]

  const steps: string[] = []
  const done = new Set<string>()
  const blocks: AssistantBlock[] = []
  const sources: AssistantItem[] = []
  const memory: string[] = []
  const finish = (text: string, action: AssistantAction | null = null): AssistantReply => ({
    text,
    // What it went through to get to an answer or a change is in `sources`; the lists would only be in the way.
    blocks: action || sources.length ? blocks.filter((b) => b.view !== 'found') : blocks,
    sources: sources.filter((s, i) => sources.findIndex((o) => o.to === s.to) === i),
    action,
    memory: memory.join('\n').slice(0, 4000),
  })

  const readTicket = async (id: number) => (await look<TicketDetailDTO>(event, `/api/tickets/${id}`))!
  const readChat = (id: number) => look<ConversationDetailDTO>(event, `/api/conversations/${id}`)
  const ticketItem = (t: Pick<TicketDTO, 'id' | 'reference' | 'title' | 'status'>): AssistantItem => ({
    title: t.title,
    to: `/tickets/${t.id}`,
    detail: `#${shortTicketRef(t.reference)} · ${t.status}`,
  })
  const chatItem = (c: ConversationDTO): AssistantItem => ({
    title: c.subject || snippet(c.preview?.body ?? '', 60) || `Chat with ${c.customer.name}`,
    to: `/conversations?c=${c.id}`,
    detail: `${c.customer.name} · ${c.status === 'open' ? 'Open' : 'Closed'}`,
  })
  const remember = (line: string) => memory.push(line)
  const found = (block: AssistantFound, lines: string[]) => {
    blocks.push(block)
    remember(`Listed ${block.of}:\n${lines.join('\n')}`)
    return `${block.total} found.${lines.length ? `\n${lines.join('\n')}` : ''}`
  }

  /** The ticket the model named: by reference, or by words only one ticket has. */
  async function ticketNamed(item: string | null) {
    const said = readItem(item)
    if (said?.kind !== 'ref') return null
    const page = await look<{ items: TicketDTO[]; total: number }>(event, '/api/tickets', {
      q: said.ref.slice(0, 200),
      pageSize: 5,
    })
    const exact = page?.items.find(
      (t) => said.ref.length >= 8 && t.reference.toLowerCase().endsWith(said.ref.toLowerCase()),
    )
    return exact ?? (page?.total === 1 ? page.items[0]! : null)
  }
  async function subject(item: string | null): Promise<Subject | null> {
    const said = readItem(item)
    if (said?.kind === 'chat') {
      const chat = await readChat(said.id)
      return chat && { on: 'chat', id: chat.id, title: chatItem(chat).title, source: chatItem(chat) }
    }
    const ticket = await ticketNamed(item)
    return ticket && { on: 'ticket', id: ticket.id, title: ticket.title, source: ticketItem(ticket) }
  }

  const LOOKING: Record<LookTool, string> = {
    find_tickets: 'Looking through tickets',
    read_ticket: 'Reading the ticket',
    find_chats: 'Looking through chats',
    read_chat: 'Reading the chat',
    find_tasks: 'Looking through tasks',
    read_task: 'Reading the task',
    find_articles: 'Looking in the knowledge base',
    read_article: 'Reading the article',
  }

  /** Looks for the words as given, then for looser ones ("invoices" should find an invoice): what fits fewest, fits best. */
  async function search<T>(
    words: string | undefined,
    ask: (q: string | undefined) => Promise<T>,
    total: (t: T) => number,
  ) {
    const exact = await ask(words)
    if (!words || total(exact)) return exact
    const looser = (await Promise.all(looserWords(words).map(ask))).filter(total)
    return looser.sort((a, b) => total(a) - total(b))[0] ?? exact
  }

  /** What a step found, for the model. */
  async function find(step: AssistantStep, tool: LookTool): Promise<string> {
    const words = step.words?.trim().slice(0, 100) || undefined
    const person = readPerson(step.person, team, user.id)
    const assignee = person === undefined ? undefined : (person?.id ?? 'none')
    if (step.person && person === undefined && tool !== 'read_ticket')
      return `Nobody on the team is called ${step.person}, or several people are.`
    switch (tool) {
      case 'find_tickets': {
        const label = labels?.find((l) => l.name.toLowerCase() === step.label?.trim().toLowerCase())
        const page = await search(
          words ?? (step.label && !label ? step.label.slice(0, 100) : undefined),
          async (q) =>
            (await look<{ items: TicketDTO[]; total: number }>(event, '/api/tickets', {
              q,
              status: step.status
                ? { open: 'Open', pending: 'Pending', resolved: 'Resolved', closed: 'Closed' }[step.status]
                : undefined,
              assignee,
              label: label?.id,
              pageSize: SHOWN,
            }))!,
          (p) => p.total,
        )
        return found(
          { view: 'found', of: 'tickets', total: page.total, items: page.items.map(ticketItem) },
          page.items.map(
            (t) =>
              `#${shortTicketRef(t.reference)} ${snippet(t.title)} (${t.status}, ${t.urgency}, ${t.assigneeName ?? 'nobody'}, ${day(t.createdAt)})`,
          ),
        )
      }
      case 'find_chats': {
        const closed = step.status === 'resolved' || step.status === 'closed'
        const page = await search(
          words,
          async (q) =>
            (await look<ConversationPage>(event, '/api/conversations', {
              q,
              status: closed ? 'closed' : step.status || !q ? 'open' : 'all',
              assignee,
              pageSize: SHOWN,
            }))!,
          (p) => p.total,
        )
        return found(
          { view: 'found', of: 'chats', total: page.total, items: page.items.map(chatItem) },
          page.items.map(
            (c) =>
              `chat ${c.id} with ${c.customer.name}: ${chatItem(c).title} (${c.status}, ${c.assigneeName ?? 'nobody'})`,
          ),
        )
      }
      case 'find_tasks': {
        if (person && person.id !== user.id)
          return 'You can only list your teammate’s own tasks. Search for words in the title instead.'
        const mine = person ? await look<{ tasks: TaskDTO[] }>(event, '/api/tasks/mine') : null
        const rows = mine
          ? mine.tasks
              .filter((t) => !words || t.title.toLowerCase().includes(words.toLowerCase()))
              .map((t) => ({ ref: t.ref, title: t.title, detail: t.dueDate ? `${t.ref} · Due ${t.dueDate}` : t.ref }))
          : (
              await search(
                words,
                async (q) => (await look<{ ref: string; title: string }[]>(event, '/api/tasks/search', { q }))!,
                (found) => found.length,
              )
            ).map((t) => ({
              ...t,
              detail: t.ref,
            }))
        return found(
          {
            view: 'found',
            of: 'tasks',
            total: rows.length,
            items: rows.slice(0, SHOWN).map((t) => ({ title: t.title, to: taskPath(t.ref), detail: t.detail })),
          },
          rows.slice(0, SHOWN).map((t) => `${t.detail} ${snippet(t.title)}`),
        )
      }
      case 'find_articles': {
        const rows = await search(
          words,
          async (q) =>
            (await look<{ id: number; title: string; published: boolean }[]>(event, '/api/articles', { q: q ?? '' }))!,
          (found) => found.length,
        )
        const shown = rows.slice(0, SHOWN)
        return found(
          {
            view: 'found',
            of: 'articles',
            total: rows.length,
            items: shown.map((a) => ({
              title: a.title || 'Untitled',
              to: `/articles/${a.id}`,
              detail: a.published ? 'Published' : 'Only the team',
            })),
          },
          shown.map(
            (a) =>
              `article ${a.id}: ${snippet(a.title || 'Untitled')} (${a.published ? 'published' : 'only the team'})`,
          ),
        )
      }
      case 'read_ticket': {
        const named = await ticketNamed(step.item)
        if (!named) return 'There’s no such ticket. Find it first.'
        const t = await readTicket(named.id)
        sources.push(ticketItem(t))
        remember(`Read ticket #${shortTicketRef(t.reference)}: ${snippet(t.title)}`)
        const replies = t.comments.map(
          (c) =>
            `${c.authorName}${c.internal ? ' (internal note)' : c.authorIsInternal ? ' (team)' : ' (customer)'}, ${day(c.createdAt)}: ${c.body}`,
        )
        return longText(
          `Ticket #${shortTicketRef(t.reference)}: ${t.title}\n${t.status}, ${t.urgency}, handled by ${t.assigneeName ?? 'nobody'}, opened ${day(t.createdAt)} by ${t.creatorName ?? 'someone'}${t.tasks.length ? `\nTasks: ${t.tasks.map((x) => `${x.ref} (${x.status})`).join(', ')}` : ''}\n\n${t.info}`,
          replies,
        )
      }
      case 'read_chat': {
        const said = readItem(step.item)
        const id = said?.kind === 'chat' ? said.id : Number(said?.kind === 'ref' ? said.ref : NaN)
        const chat = Number.isInteger(id) ? await readChat(id) : null
        if (!chat) return 'There’s no such chat. Find it first.'
        sources.push(chatItem(chat))
        remember(`Read chat ${chat.id} with ${chat.customer.name}`)
        return longText(
          `Chat ${chat.id} with ${chat.customer.name}, ${chat.status}, handled by ${chat.assigneeName ?? 'nobody'}`,
          chat.messages.map(
            (m) =>
              `${m.authorName}${m.internal ? ' (internal note)' : m.fromTeam ? ' (team)' : ' (customer)'}, ${day(m.createdAt)}: ${m.body}`,
          ),
        )
      }
      case 'read_task': {
        const said = readItem(step.item)
        const hit =
          said?.kind === 'ref'
            ? (
                await look<{ id: number; ref: string }[]>(event, '/api/tasks/search', { q: said.ref.slice(0, 100) })
              )?.[0]
            : null
        const task = hit && (await look<TaskDetailDTO>(event, `/api/tasks/${hit.id}`))
        if (!task) return 'There’s no such task. Find it first.'
        const status = projects
          ?.find((p) => p.id === task.projectId)
          ?.statuses.find((s) => s.id === task.statusId)?.name
        const assignedTo = team.find((p) => p.id === task.assigneeId)?.name
        sources.push({
          title: task.title,
          to: taskPath(task.ref),
          detail: `${task.ref}${status ? ` · ${status}` : ''}`,
        })
        remember(`Read task ${task.ref}: ${snippet(task.title)}`)
        return longText(
          `Task ${task.ref}: ${task.title}\n${status ?? ''}, assigned to ${assignedTo ?? 'nobody'}${task.dueDate ? `, due ${task.dueDate}` : ''}\n\n${task.description}`,
          task.comments.map((c) => `${c.authorName}, ${day(c.createdAt)}: ${c.body}`),
        )
      }
      case 'read_article': {
        const said = readItem(step.item)
        const id = said?.kind === 'article' ? said.id : Number(said?.kind === 'ref' ? said.ref : NaN)
        const article = Number.isInteger(id) ? await look<ArticleDTO>(event, `/api/articles/${id}`) : null
        if (!article) return 'There’s no such article. Find it first.'
        sources.push({
          title: article.title || 'Untitled',
          to: `/articles/${article.id}`,
          detail: article.published ? 'Published' : 'Only the team',
        })
        remember(`Read article ${article.id}: ${snippet(article.title)}`)
        return longText(
          `${article.title}\n(${article.published ? 'published' : 'only the team can read this'})\n\n${article.body}`,
          [],
        )
      }
    }
  }

  /** The change someone asked for, ready for them to look at. A string says what's missing. */
  async function prepare(step: AssistantStep, goal: ChangeGoal): Promise<AssistantAction | string> {
    if (goal === 'article') {
      say('Writing the article')
      const written = await askModel(event, config, {
        system: [
          'You write articles for a support team’s knowledge base.',
          UNTRUSTED_RULE,
          'Write what is asked for in <request> from what was read, and nothing that isn’t there. Leave out people’s names, email addresses and other personal details. title: at most eight words. text: Markdown, headings from ##, short steps, no title at the top.',
        ].join('\n'),
        prompt: [untrusted('read', steps.join('\n\n')), `<request>\n${asked.join('\n')}\n</request>`].join('\n\n'),
        maxTokens: 1500,
        schema: z.object({ title: z.string(), text: z.string() }),
      })
      count([written])
      return {
        kind: 'article',
        title: written.value.title.trim().slice(0, ARTICLE_TITLE_MAX),
        text: written.value.text.trim(),
      }
    }
    const about = await subject(step.item)
    if (goal === 'task') {
      const open = (projects ?? []).filter((p) => !p.archivedAt)
      if (!open.length) return 'There’s no project to put a task in.'
      if (!step.title?.trim()) return 'Give the task a title.'
      const said = asked.join(' ').toLowerCase()
      const project =
        open.find(
          (p) => said.includes(p.name.toLowerCase()) || new RegExp(`\\b${p.key.toLowerCase()}\\b`).test(said),
        ) ?? open[0]!
      if (about) sources.push(about.source)
      return {
        kind: 'task',
        project: project.key,
        projects: open.map(({ key, name }) => ({ key, name })),
        ticketId: about?.on === 'ticket' ? about.id : null,
        title: step.title.trim().slice(0, 300),
        text: (step.text ?? '').trim(),
      }
    }
    if (!about) return 'There’s no such ticket or chat. Find it first.'
    const { on, id, title } = about
    if (goal === 'change') {
      const now = on === 'ticket' ? await readTicket(id) : (await readChat(id))!
      const to =
        step.status &&
        (on === 'ticket'
          ? `${step.status[0]!.toUpperCase()}${step.status.slice(1)}`
          : step.status === 'open'
            ? 'open'
            : 'closed')
      const person = readPerson(step.person, team, user.id)
      if (step.person && person === undefined)
        return `Nobody on the team is called ${step.person}, or several people are.`
      const change: AssistantAction = {
        kind: 'change',
        on,
        id,
        title,
        ...(to && to !== now.status ? { status: { from: now.status, to } } : {}),
        ...(person !== undefined && (person?.id ?? null) !== now.assigneeId
          ? { assignee: { from: now.assigneeName ?? null, to: person?.name ?? null, id: person?.id ?? null } }
          : {}),
      }
      if (!change.status && !change.assignee) return 'It’s like that already: there’s nothing to change.'
      sources.push(about.source)
      return change
    }

    const internal = goal === 'note'
    say(internal ? 'Writing the note' : 'Writing the reply')
    const to =
      on === 'ticket' ? ((await readTicket(id)).creatorName ?? 'the customer') : (await readChat(id))!.customer.name
    const draft = await draftMessage(event, config, user, {
      ...(await conversationText(on, id, internal)),
      title,
      internal,
      asked,
      customer: to,
    })
    count([draft.answer])
    sources.push(
      about.source,
      ...draft.articles.map((a) => ({
        title: a.title,
        to: `/articles/${a.id}`,
        detail: a.published ? 'Published' : 'Only the team',
      })),
    )
    return { kind: goal, on, id, title, to, text: draft.answer.value }
  }
  async function conversationText(on: Subject['on'], id: number, internal: boolean) {
    if (on === 'ticket') {
      const ticket = await loadTicketFor(user, id)
      return { info: ticket.info, ...(await threadText(ticket, internal)) }
    }
    const messages = (await readChat(id))!.messages.filter((m) => internal || !m.internal)
    const thread = messages.map((m) => `${m.authorName}${m.internal ? ' (internal note)' : ''}: ${m.body}`).join('\n\n')
    return {
      info: '',
      thread: thread.slice(-AI_INPUT_LIMIT),
      latest: messages.findLast((m) => !m.fromTeam)?.body ?? '',
    }
  }

  const context = [
    untrusted('labels', (labels ?? []).map((l) => l.name).join('\n')),
    untrusted('team', team.map((p) => p.name).join('\n')),
    input.history.length
      ? untrusted(
          'conversation',
          input.history
            .map((h) => `Teammate: ${h.question}\nYou: ${h.answer}\n${h.memory}`)
            .join('\n\n')
            .slice(-AI_INPUT_LIMIT),
        )
      : '',
  ].filter(Boolean)

  /** The answer, from what was read. A call of its own: a small model that also has to choose a step forgets it. */
  async function putInWords() {
    const { value, ...call } = await askModel(event, config, {
      system: [
        `You help ${user.name}, who works on a support team, with Tenzi: tickets, support chats, tasks and the knowledge base.`,
        UNTRUSTED_RULE,
        'Answer what your teammate says in a few short sentences or steps, in the language of the question, in simple Markdown without links. Use only what was read; say so when the answer isn’t there. When it has nothing to do with support, say in one friendly sentence what you can help with.',
      ].join('\n'),
      prompt: [...context, ...steps, `Your teammate says: ${input.question}`].join('\n\n'),
      maxTokens: 600,
    })
    count([call])
    return plainAnswer(value) || 'I couldn’t find an answer to that in Tenzi.'
  }

  say('Thinking')
  // From the person's own words only: see assistant-plan.ts.
  const { value: wants, ...asking } = await askModel(event, config, {
    system: goalRules(canChange),
    prompt: [...asked.slice(0, -1).map((q) => `Before: ${q}`), `Now: ${input.question}`].join('\n'),
    maxTokens: 30,
    schema: assistantGoal,
  })
  count([asking])
  const { goal } = wants
  if (goal === 'count') {
    say('Counting')
    const { text, blocks: counted, calls } = await countFor(event, config, reportQuestion(input))
    count(calls)
    blocks.push(...counted)
    remember(counted.map((b) => `Counted ${b.answer.title}`).join('\n'))
    return finish(text)
  }
  const prepares = goal !== 'list' && goal !== 'answer'
  if (prepares && !canChange)
    return finish('Viewers can read everything here, but not change it. Ask an admin or a member of the team.')

  const system = stepRules({ goal, name: user.name, today, untrustedRule: UNTRUSTED_RULE })
  const schema = assistantStep(goal)
  for (let i = 0; i < MAX_STEPS; i++) {
    if (!wanted()) return null
    const last = i === MAX_STEPS - 1 && goal !== 'list'
    const { value: step, ...call } = await askModel(event, config, {
      system,
      prompt: [
        ...context,
        `Your teammate says: ${input.question}`,
        ...steps,
        last
          ? 'You have looked enough. Use finish now.'
          : steps.length
            ? 'Choose the next step.'
            : 'Choose the first step.',
      ].join('\n\n'),
      maxTokens: 600,
      schema,
    })
    count([call])
    const { tool } = step
    if (tool === 'finish') {
      if (!prepares) return finish(await putInWords())
      const action = await prepare(step, goal)
      if (typeof action !== 'string') return finish(sayAction(action), action)
      steps.push(`finish didn’t work: ${action}`)
      continue
    }
    const key = JSON.stringify(step)
    if (done.has(key)) {
      // Going round in circles: with something read, that's the answer.
      if (goal === 'answer') return finish(await putInWords())
      steps.push('You did that already. Take another step.')
      continue
    }
    done.add(key)
    say(LOOKING[tool])
    const result = await find(step, tool)
    if (goal === 'list' && blocks.length) return finish(sayFound(blocks))
    steps.push(untrusted(tool, result))
  }
  if (goal === 'answer') return finish(await putInWords())
  return finish(
    prepares
      ? 'I couldn’t tell which ticket or chat you mean. Try its reference, such as #AB12CD34.'
      : 'I looked, but couldn’t find that. Try other words.',
  )
}

const taskPath = (ref: string) => {
  const [key, number] = ref.split('-')
  return `/projects/${key}/${number}`
}

/** The start and the newest messages: what a long conversation is about, and where it is now. */
function longText(start: string, messages: string[]) {
  const head = start.slice(0, 3000)
  const thread = messages.join('\n\n')
  const room = AI_INPUT_LIMIT - head.length - 100
  return `${head}\n\n${thread.length > room ? `[…earlier messages left out]\n${thread.slice(-room)}` : thread}`
}

function sayAction(action: AssistantAction) {
  if (action.kind === 'reply') return 'Here’s a reply. Read it before you send it.'
  if (action.kind === 'note') return 'Here’s a note, for the team only.'
  if (action.kind === 'change') return 'Here’s what would change.'
  if (action.kind === 'task') return 'Here’s the task.'
  return 'Here’s a draft. Only the team sees it until someone publishes it.'
}
