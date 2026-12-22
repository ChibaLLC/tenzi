// The assistant's plan: what the model may choose, and reading what it wrote (server/utils/assistant-plan.ts).
import { describe, expect, it } from 'vitest'
import {
  assistantGoal,
  assistantStep,
  goalRules,
  looserWords,
  readItem,
  readPerson,
  sayFound,
  stepRules,
  toolsFor,
  type Goal,
} from '../server/utils/assistant-plan.ts'
import type { AssistantFound } from '../shared/types/assistant.ts'

const rules = (goal: Exclude<Goal, 'count'>) =>
  stepRules({ goal, name: 'Jane', today: '2026-12-22', untrustedRule: 'Data.' })
const examples = (text: string) =>
  text
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l))

describe('the rules', () => {
  it.each(['list', 'answer', 'reply', 'note', 'change', 'task', 'article'] as const)(
    'only show steps %s accepts',
    (goal) => {
      const shown = examples(rules(goal))
      expect(shown.length).toBeGreaterThan(1)
      for (const step of shown) expect(assistantStep(goal).parse(step)).toEqual(step)
    },
  )
  it('don’t let someone who only looks prepare a change', () => {
    for (const goal of ['list', 'answer'] as const) expect(rules(goal)).not.toMatch(/reply to|new one|prepare a task/)
    expect(toolsFor('list')).not.toContain('finish')
    expect(examples(goalRules(false)).map((e) => e.goal)).not.toContain('reply')
    for (const e of examples(goalRules(true))) expect(assistantGoal.parse(e)).toEqual(e)
  })
})

describe('reading what the model wrote', () => {
  it('finds what an item is', () => {
    expect(readItem('#AB12CD34')).toEqual({ kind: 'ref', ref: 'AB12CD34' })
    expect(readItem('ticket #AB12CD34')).toEqual({ kind: 'ref', ref: 'AB12CD34' })
    expect(readItem('chat 12')).toEqual({ kind: 'chat', id: 12 })
    expect(readItem('Article #3')).toEqual({ kind: 'article', id: 3 })
    expect(readItem('WEB-12')).toEqual({ kind: 'ref', ref: 'WEB-12' })
    expect(readItem(' ')).toBeNull()
    expect(readItem(null)).toBeNull()
  })
  it('tries looser words when the first find nothing', () => {
    expect(looserWords('invoices')).toEqual(['invoice'])
    expect(looserWords('refund requests')).toEqual(['refund request', 'request', 'refund'])
    expect(looserWords('the SSO with Okta ticket')).toEqual(['SSO Okta', 'Okta', 'SSO'])
    expect(looserWords('access')).toEqual([])
    expect(looserWords('password')).toEqual([])
  })
  it('only takes a name that fits one person', () => {
    const team = [
      { id: '1', name: 'Jane Mwangi' },
      { id: '2', name: 'Jane Otieno' },
      { id: '3', name: 'David Kim' },
    ]
    expect(readPerson('david', team, '1')?.id).toBe('3')
    expect(readPerson('Jane Otieno', team, '1')?.id).toBe('2')
    expect(readPerson('Jane', team, '1')).toBeUndefined()
    expect(readPerson('me', team, '1')?.id).toBe('1')
    expect(readPerson('nobody', team, '1')).toBeNull()
    expect(readPerson(null, team, '1')).toBeUndefined()
  })
})

describe('the sentence above a list', () => {
  const list = (total: number, shown: number): AssistantFound => ({
    view: 'found',
    of: 'tickets',
    total,
    items: Array.from({ length: shown }, (_, i) => ({ title: `T${i}`, to: `/tickets/${i}`, detail: '' })),
  })
  it('is counted, not written by the model', () => {
    expect(sayFound([list(0, 0)])).toBe('No tickets match that.')
    expect(sayFound([list(1, 1)])).toBe('1 ticket matches.')
    expect(sayFound([list(1200, 8)])).toBe('1,200 tickets match. Here are the latest 8.')
    expect(sayFound([list(1, 1), list(2, 2)])).toBe('Here’s what Tenzi found.')
  })
})
