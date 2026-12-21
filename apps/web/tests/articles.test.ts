import { describe, expect, it } from 'vitest'
import {
  keepsText,
  articleDepth,
  articleFamily,
  articleIdFromSlug,
  articleTree,
  dropPlace,
  mentionedNames,
  publicArticlePath,
  questionWords,
  searchWords,
} from '../shared/utils/articles'

const items = [
  { id: 1, parentId: null },
  { id: 2, parentId: 1 },
  { id: 3, parentId: 2 },
  { id: 4, parentId: null },
  { id: 5, parentId: 1 },
]

describe('the tree of articles', () => {
  it('nests in order, and lists orphans at the top', () => {
    const tree = articleTree([...items, { id: 9, parentId: 77 }])
    expect(tree.map((node) => node.id)).toEqual([1, 4, 9])
    expect(tree[0]!.children.map((node) => node.id)).toEqual([2, 5])
    expect(tree[0]!.children[0]!.children[0]!.id).toBe(3)
  })
  it('knows what is inside an article and how deep it is', () => {
    expect([...articleFamily(items, 1)].toSorted()).toEqual([1, 2, 3, 5])
    expect([...articleFamily(items, 4)]).toEqual([4])
    expect(articleDepth(items, 3)).toBe(3)
    expect(articleDepth(items, null)).toBe(0)
  })
  it('finds the place of a drop, never inside itself', () => {
    expect(dropPlace(items, 4, 1, 'inside')).toEqual({ parentId: 1, index: 2 })
    expect(dropPlace(items, 4, 5, 'before')).toEqual({ parentId: 1, index: 1 })
    expect(dropPlace(items, 2, 5, 'after')).toEqual({ parentId: 1, index: 1 })
    expect(dropPlace(items, 5, 4, 'after')).toEqual({ parentId: null, index: 2 })
    expect(dropPlace(items, 1, 3, 'inside')).toBeNull()
    expect(dropPlace(items, 1, 1, 'after')).toBeNull()
  })
})

describe('help centre addresses', () => {
  it('are readable and end with the number', () => {
    expect(publicArticlePath(12, 'Reset your password?')).toBe('/help/reset-your-password-12')
    expect(publicArticlePath(3, 'Café — Ñandú')).toBe('/help/cafe-nandu-3')
    expect(publicArticlePath(7, '???')).toBe('/help/7')
  })
  it('are found by the number, whatever comes before it', () => {
    expect(articleIdFromSlug('an-old-title-12')).toBe(12)
    expect(articleIdFromSlug('12')).toBe(12)
    expect(articleIdFromSlug('windows-11-setup')).toBeNull()
    expect(articleIdFromSlug('')).toBeNull()
  })
})

describe('search', () => {
  it('takes each word once, at most eight', () => {
    expect(searchWords('Reset RESET a password')).toEqual(['reset', 'password'])
    expect(searchWords('one two three four five six seven eight nine')).toHaveLength(8)
  })
  it('leaves the words of any question out of suggestions', () => {
    expect(questionWords('How can I reset my password?')).toEqual(['reset', 'password'])
    expect(questionWords('Please help, not working')).toEqual(['working'])
  })
})

describe('mentions', () => {
  it('finds names outside code and email addresses', () => {
    const text = 'Ask @Jane, (@sam.b) or @li-wei.\n`@code` jane@example.com\n```\n@fence\n```'
    expect([...mentionedNames(text)]).toEqual(['jane', 'sam.b', 'li-wei'])
  })
})

describe('what the editor keeps', () => {
  it('knows its own way of writing from a loss', () => {
    expect(keepsText('# A\n* b\n* c\n\n1. d\n1. e', '# A\n\n- b\n- c\n\n1. d\n2. e')).toBe(true)
    expect(
      keepsText('See https://x.example/a & <b', 'See [https://x.example/a](https://x.example/a) &amp; &lt;b'),
    ).toBe(true)
    expect(keepsText('A\n\n| Plan | Price |\n| --- | --- |\n| S | 5 |', 'A')).toBe(false)
    expect(keepsText('| Plan | Price |\n| --- | --- |\n| S | 5 |', 'Plan Price S 5')).toBe(false)
    expect(keepsText('- [x] Done', '- Done')).toBe(false)
    expect(keepsText('Text <kbd>Ctrl</kbd>', 'Text Ctrl')).toBe(false)
  })
})
