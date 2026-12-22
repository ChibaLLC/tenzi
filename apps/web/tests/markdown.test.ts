import { parseMarkdown } from '@nuxtjs/mdc/runtime'
import { expect, it } from 'vitest'
import { boldMentions, userMarkdown } from '../app/utils/markdown'

it('shows tasks as named boxes nobody can change, and drops HTML', async () => {
  const { body } = await parseMarkdown('- [x] a\n- [ ] b\n\n<input type="text">', userMarkdown as never)
  const boxes: unknown[] = []
  const visit = (node: any) => {
    if (node.tag === 'input') boxes.push(node.props)
    node.children?.forEach(visit)
  }
  visit(body)
  expect(boxes).toEqual([
    expect.objectContaining({ checked: true, disabled: true, ariaLabel: 'Done' }),
    expect.objectContaining({ disabled: true, ariaLabel: 'Not done' }),
  ])
})

it('makes a mention bold however the article editor wrote it', () => {
  expect(boldMentions('Ask @jane\\_doe and @jane_doe', ['jane_doe'])).toBe('Ask **@jane\\_doe** and **@jane_doe**')
})
