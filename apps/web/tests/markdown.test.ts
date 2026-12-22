import { parseMarkdown } from '@nuxtjs/mdc/runtime'
import { expect, it } from 'vitest'
import { boldMentions, isFileLink, userMarkdown } from '../app/utils/markdown'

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

it('knows a stored file from a page of the app, under a base path too', () => {
  expect(isFileLink('/files/3/guide.pdf', '/')).toBe(true)
  expect(isFileLink('/acme/files/3/guide.pdf', '/acme/')).toBe(true)
  expect(isFileLink('/help/files-12', '/')).toBe(false)
  expect(isFileLink('https://x.example/files/3/a.pdf', '/')).toBe(false)
  expect(isFileLink(undefined, '/')).toBe(false)
})
