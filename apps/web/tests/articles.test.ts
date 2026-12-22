import { describe, expect, it } from 'vitest'
import {
  applyArticleChange,
  articleDepth,
  articleFamily,
  articleIdFromSlug,
  articleTree,
  dropPlace,
  mentionedNames,
  publicArticlePath,
  questionWords,
  searchWords,
  shiftPlace,
  wordPatterns,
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
  it('moves one up or down among the articles beside it, for the keyboard', () => {
    expect(shiftPlace(items, 5, -1)).toEqual({ parentId: 1, index: 0 })
    expect(shiftPlace(items, 2, 1)).toEqual({ parentId: 1, index: 1 })
    expect(shiftPlace(items, 1, 1)).toEqual({ parentId: null, index: 1 })
    expect(shiftPlace(items, 2, -1)).toBeNull()
    expect(shiftPlace(items, 4, 1)).toBeNull()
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

describe('search for what the editor writes', () => {
  it('splits words at underscores, which the editor escapes', () => {
    expect(searchWords('ERR_TIMEOUT')).toEqual(['err', 'timeout'])
  })
  it('looks for letters beyond A to Z with a capital and in capitals', () => {
    expect(wordPatterns('пароль')).toEqual(['%пароль%', '%Пароль%', '%ПАРОЛЬ%'])
    expect(wordPatterns('reset')).toEqual(['%reset%'])
  })
  it('keeps every pattern within the 50 bytes D1 accepts', () => {
    for (const word of searchWords('如何重置我的帐户密码并重新登录系统 ' + 'a'.repeat(200)))
      for (const pattern of wordPatterns(word)) expect(new TextEncoder().encode(pattern).length).toBeLessThanOrEqual(50)
    expect(wordPatterns('如何重置我的帐户密码并重新登录系统')[0]).toBe('%如何重置我的帐户密码并重新登录系%')
  })
})

describe('mentions the editor wrote', () => {
  it('finds a name with an underscore, written with a backslash', () => {
    expect([...mentionedNames('Ask @jane\\_doe first')]).toEqual(['jane_doe'])
  })
})

describe('the list after a teammate’s change', () => {
  const list = [
    { id: 1, parentId: null, title: 'A', published: false, changed: false },
    { id: 2, parentId: 1, title: 'B', published: true, changed: false },
  ]
  const by = { byId: 'u', byName: 'Ana' }
  it('changes the row of a saved article without loading the list', () => {
    const item = { ...list[1]!, title: 'B2', changed: true }
    expect(applyArticleChange(list, { id: 2, revision: 3, ...by, item })).toEqual([list[0], item])
  })
  it('loads the list again after an article is added, moved or deleted', () => {
    expect(applyArticleChange(list, { id: 2, revision: null, ...by })).toBeNull()
    const item = { id: 9, parentId: null, title: 'New', published: false, changed: false }
    expect(applyArticleChange(list, { id: 9, revision: 1, ...by, item })).toBeNull()
  })
})
