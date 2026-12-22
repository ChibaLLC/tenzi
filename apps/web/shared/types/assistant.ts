import type { ReportBlock } from '../utils/reports'

/** Something the assistant found, as a link to it. */
export interface AssistantItem {
  title: string
  to: string
  detail: string
}
/** A list Tenzi looked up. The model picks what to look for; the rows come from the database. */
export interface AssistantFound {
  view: 'found'
  of: 'tickets' | 'chats' | 'tasks' | 'articles'
  total: number
  items: AssistantItem[]
}
export type AssistantBlock = ReportBlock | AssistantFound

/**
 * A change the assistant prepared. It can't make one: the page shows it, and the person's own click sends it to the
 * endpoint every other page uses (app/components/assistant/Action.vue).
 */
export type AssistantAction =
  | { kind: 'reply' | 'note'; on: 'ticket' | 'chat'; id: number; title: string; to: string; text: string }
  | {
      kind: 'change'
      on: 'ticket' | 'chat'
      id: number
      title: string
      status?: { from: string; to: string }
      assignee?: { from: string | null; to: string | null; id: string | null }
    }
  | {
      kind: 'task'
      project: string
      projects: { key: string; name: string }[]
      ticketId: number | null
      title: string
      text: string
    }
  | { kind: 'article'; title: string; text: string }

export interface AssistantReply {
  text: string
  blocks: AssistantBlock[]
  /** What it read to answer, to check the answer against. */
  sources: AssistantItem[]
  action: AssistantAction | null
  /** What it saw, for the next question ("the second one"). Goes back with it; nothing is stored. */
  memory: string
}
/** One line of the answer's stream (newline-delimited JSON). */
export type AssistantEvent =
  { type: 'step'; text: string } | ({ type: 'reply' } & AssistantReply) | { type: 'problem'; message: string }
