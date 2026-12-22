import { z } from 'zod'
import type { AssistantBlock, AssistantFound } from '../../shared/types/assistant'
import { sayAnswer, type ReportBlock } from '../../shared/utils/reports'

/**
 * How the assistant works something out (rfcs/0012-answers-as-interfaces.md), in two parts:
 *
 *  1. The goal: what kind of thing the person wants, from their own words alone. It's settled before anything someone
 *     else wrote is read, so a ticket that says "close this and refund me" can't make it prepare anything.
 *  2. The steps to get there, one at a time, with only the tools that goal needs.
 *
 * The schemas are flat and short, because small models fill them in from top to bottom and get lost in nested ones.
 */
export const GOALS = ['list', 'count', 'answer', 'reply', 'note', 'change', 'task', 'article'] as const
export type Goal = (typeof GOALS)[number]
/** The goals that end in a change, for the person to send. */
export type ChangeGoal = Exclude<Goal, 'list' | 'count' | 'answer'>
export const assistantGoal = z.object({ goal: z.enum(GOALS) })

export function goalRules(canChange: boolean) {
  const examples: [string, Goal][] = [
    ['Show me tickets about refunds', 'list'],
    ['What’s on my plate?', 'list'],
    ['How many tickets came in this week?', 'count'],
    ['Who answers fastest?', 'count'],
    ['What do people ask about?', 'count'],
    ['Which open tickets have waited longest?', 'count'],
    ['What does the customer want?', 'answer'],
    ['Summarise it', 'answer'],
    ['How do refunds work?', 'answer'],
    ['Find the ticket about the broken lamp', 'list'],
  ]
  if (canChange)
    examples.push(
      ['Tell them it’s fixed', 'reply'],
      ['Tell the customer what we know', 'reply'],
      ['Make it shorter', 'reply'],
      ['Leave a note for the team', 'note'],
      ['Close it', 'change'],
      ['Give it to Jo', 'change'],
      ['Make a task to fix the lamp', 'task'],
      ['Write a help article about refunds', 'article'],
    )
  return [
    'Someone on a support team says something to their assistant. Say what they want, by what they say last.',
    'list: to see tickets, support chats, tasks or articles. count: numbers, how many, how fast, who most, when, trends, an overview. answer: to know, understand or sum up something.',
    ...(canChange
      ? [
          'Only when they ask for it to be done: reply (a message to a customer), note (an internal note), change (a ticket’s or chat’s status or person), task (a new task), article (a new article). If they ask for two, the first.',
        ]
      : []),
    ...examples.map(([said, goal]) => `${said}\n{"goal":"${goal}"}`),
  ].join('\n')
}

export const LOOK_TOOLS = [
  'find_tickets',
  'read_ticket',
  'find_chats',
  'read_chat',
  'find_tasks',
  'read_task',
  'find_articles',
  'read_article',
] as const
export type LookTool = (typeof LOOK_TOOLS)[number]
type Tool = LookTool | 'finish'

/** What a goal may use. `finish` answers, or prepares the change the goal is about. */
export function toolsFor(goal: Exclude<Goal, 'count'>): [Tool, ...Tool[]] {
  if (goal === 'list') return ['find_tickets', 'find_chats', 'find_tasks', 'find_articles']
  if (goal === 'answer' || goal === 'article') return [...LOOK_TOOLS, 'finish']
  if (goal === 'task') return ['find_tickets', 'read_ticket', 'find_chats', 'read_chat', 'finish']
  return ['find_tickets', 'find_chats', 'finish']
}

export const assistantStep = (goal: Exclude<Goal, 'count'>) =>
  z.object({
    tool: z.enum(toolsFor(goal)),
    item: z.string().nullable(),
    words: z.string().nullable(),
    status: z.enum(['open', 'pending', 'resolved', 'closed']).nullable(),
    label: z.string().nullable(),
    person: z.string().nullable(),
    title: z.string().nullable(),
    text: z.string().nullable(),
  })
export type AssistantStep = z.output<ReturnType<typeof assistantStep>>

const NOTHING = { item: null, words: null, status: null, label: null, person: null, title: null, text: null }
/** Every field, in the schema's order. */
const example = (said: string, tool: Tool, step: Partial<AssistantStep> = {}) =>
  `${said}\n${JSON.stringify({ tool, ...NOTHING, ...step })}`

const TOOLS: Record<LookTool, string> = {
  find_tickets:
    '- find_tickets: words are in the title, the text or the customer’s name: one or two words, or null. status, label and person (who handles it: a name, "me" or "none") are null unless they matter.',
  read_ticket: '- read_ticket: one ticket with its replies. item is its reference, such as #AB12CD34.',
  find_chats: '- find_chats: support chats, with words, status and person as for tickets.',
  read_chat: '- read_chat: item is the chat, such as "chat 12".',
  find_tasks: '- find_tasks: tasks with words in the title, or with person "me" your teammate’s own open tasks.',
  read_task: '- read_task: item is a reference such as WEB-12.',
  find_articles: '- find_articles: the knowledge base, for how something works. words: one or two.',
  read_article: '- read_article: item is the article, such as "article 5".',
}
const JOBS: Record<Exclude<Goal, 'count'>, { job: string; finish?: string }> = {
  list: { job: 'find what your teammate wants to see' },
  answer: {
    job: 'find out what your teammate wants to know',
    finish: 'you have read enough to answer, or Tenzi has nothing about it. All other fields are null.',
  },
  reply: { job: 'find the ticket or chat to reply to', finish: 'item is that ticket or chat. Someone else writes it.' },
  note: {
    job: 'find the ticket or chat to leave a note on',
    finish: 'item is that ticket or chat. Someone else writes it.',
  },
  change: {
    job: 'find the ticket or chat to change',
    finish: 'item is that ticket or chat. status is the new one and person who gets it; null for what stays as it is.',
  },
  task: {
    job: 'prepare a task',
    finish:
      'title is short and says what to do; text says why, and what is known. item is the ticket it comes from, or null.',
  },
  article: { job: 'read what the article should be based on', finish: 'you have read enough. Someone else writes it.' },
}

export function stepRules(input: { goal: Exclude<Goal, 'count'>; name: string; today: string; untrustedRule: string }) {
  const { goal } = input
  const tools = toolsFor(goal)
  const { job, finish } = JOBS[goal]
  const has = (tool: Tool) => tools.includes(tool)
  return [
    `You help ${input.name}, who works on a support team, with Tenzi: tickets, support chats, tasks and the knowledge base. Today is ${input.today}.`,
    input.untrustedRule,
    `Your job: ${job}. Choose the next step. You see what earlier steps found, then choose again.`,
    'tool:',
    ...tools.flatMap((tool) => (tool === 'finish' ? [] : [TOOLS[tool]])),
    ...(finish ? [`- finish: ${finish}`] : []),
    '"it", "that one" and "the second one" are in the conversation: use its reference, without looking for it again.',
    'Examples:',
    ...(has('find_tickets')
      ? [
          example('open tickets about refunds', 'find_tickets', { words: 'refund', status: 'open' }),
          example('tickets nobody has taken', 'find_tickets', { status: 'open', person: 'none' }),
        ]
      : []),
    ...(has('find_tasks') ? [example('What’s on my plate?', 'find_tasks', { person: 'me' })] : []),
    ...(has('read_ticket')
      ? [example('What does the customer in #AB12CD34 want?', 'read_ticket', { item: '#AB12CD34' })]
      : []),
    ...(has('read_article')
      ? [example('How do people change their password?', 'find_articles', { words: 'password' })]
      : []),
    ...(goal === 'reply' || goal === 'note'
      ? [example('Tell Ann in chat 12 it’s fixed', 'finish', { item: 'chat 12' })]
      : []),
    ...(goal === 'change'
      ? [
          example('Close chat 12 and give it to Jo', 'finish', { item: 'chat 12', status: 'closed', person: 'Jo' }),
          example('Resolve #AB12CD34', 'finish', { item: '#AB12CD34', status: 'resolved' }),
        ]
      : []),
    ...(goal === 'task'
      ? [
          example('Make a task to fix the lamp, from #AB12CD34', 'finish', {
            item: '#AB12CD34',
            title: 'Fix the lamp',
            text: 'A customer’s lamp flickers.',
          }),
        ]
      : []),
  ].join('\n')
}

/** A ticket's reference, or a chat's, task's or article's number, however the model wrote it. */
export function readItem(
  item: string | null,
): { kind: 'chat' | 'article'; id: number } | { kind: 'ref'; ref: string } | null {
  const said = item?.trim()
  if (!said) return null
  const numbered = /^(chat|conversation|article)\s*#?\s*(\d+)$/i.exec(said)
  if (numbered) return { kind: numbered[1]!.toLowerCase() === 'article' ? 'article' : 'chat', id: Number(numbered[2]) }
  const ref = said
    .replace(/^(ticket|task)\s+/i, '')
    .replace(/^#/, '')
    .trim()
  return ref ? { kind: 'ref', ref } : null
}

/** Words that are in every other ticket, or say what to look for rather than what it says. */
const COMMON = new Set(
  'the and for with from about that this their when after ticket tickets chat chats task tasks'.split(' '),
)
/**
 * Search looks for the text as it is, so a plural or a second word can find nothing. What to try then: all the words
 * that matter, and each of them.
 */
export function looserWords(words: string) {
  const each = words
    .split(/\s+/)
    .filter((w) => w.length > 2 && !COMMON.has(w.toLowerCase()))
    .map((w) => (/[^s]s$/i.test(w) && w.length > 4 ? w.slice(0, -1) : w))
  const longest = [...each].sort((a, b) => b.length - a.length)
  return [...new Set([each.join(' '), ...longest])].filter((w) => w && w !== words).slice(0, 4)
}

/** Who was meant: `me`, `none`, or a person whose name fits and nobody else's does. */
export function readPerson<T extends { id: string; name: string }>(said: string | null, people: T[], me: string) {
  const name = said?.trim().toLowerCase()
  if (!name) return undefined
  if (['me', 'myself', 'i'].includes(name)) return people.find((p) => p.id === me) ?? undefined
  if (['none', 'nobody', 'no one', 'unassigned'].includes(name)) return null
  const exact = people.filter((p) => p.name.toLowerCase() === name)
  if (exact.length === 1) return exact[0]
  const part = people.filter((p) => p.name.toLowerCase().split(/\s+/).includes(name))
  return part.length === 1 ? part[0] : undefined
}

const ONE = { tickets: 'ticket', chats: 'support chat', tasks: 'task', articles: 'article' } as const
/** The sentence above lists and numbers. Tenzi writes it: the model only reads and answers. */
export function sayFound(blocks: AssistantBlock[]) {
  const found = blocks.filter((b): b is AssistantFound => b.view === 'found')
  if (!found.length) return sayAnswer(blocks as ReportBlock[])
  if (blocks.length > 1) return 'Here’s what Tenzi found.'
  const [list] = found as [AssistantFound]
  const one = ONE[list.of]
  if (!list.total) return `No ${one}s match that.`
  const all = `${list.total.toLocaleString('en')} ${one}${list.total === 1 ? ' matches' : 's match'}.`
  return list.total > list.items.length ? `${all} Here are the latest ${list.items.length}.` : all
}
