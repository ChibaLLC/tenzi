import { MarkdownManager } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it } from 'vitest'
import { articleExtensions, leavesNothing, textOwner } from '../../shared/utils/article/editor'
import { keepsText } from '../../shared/utils/article/text'

const manager = new MarkdownManager({
  markedOptions: { gfm: true },
  // As in the article's editor (TextEditor.vue).
  extensions: [StarterKit.configure({ underline: false, heading: { levels: [1, 2, 3, 4] } }), ...articleExtensions],
})
/** What the editor writes after opening a text. */
const reopen = (text: string) => manager.serialize(manager.parse(text))

describe('texts the editor holds', () => {
  const same: Record<string, string> = {
    'a table with alignment, links, code and pipes':
      '| Plan | Price | Note |\n| :--- | ---: | :-: |\n| `a \\| b` | [Site](https://x.example/a) | c \\| d **b** |\n| | 1 |',
    'a table without outer pipes': 'Plan | Price\n--- | ---\nS | 5',
    'a table between paragraphs': 'Before\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nAfter',
    'nested and ticked tasks': '- [ ] one\n- [x] two\n  - [X] deep\n    - [ ] deeper\n- [ ] three',
    'tasks among other lists': '- [ ] one\n  - plain\n    1. number\n- normal\n- [x] two',
    'tasks with stars and pluses': '* [ ] star\n+ [x] plus',
    'loose tasks with paragraphs and code': '- [ ] a\n\n  Second\n\n- [x] b\n\n  ```\n  - [ ] code\n  ```',
    'quotes with both': '> - [x] quoted\n>\n> | a | b |\n> |:--|---|\n> | 1 | 2 |',
    'a table in a list': '- item\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |',
    'code that looks like both': '```\n- [ ] no\n| a | b |\n|---|---|\n<b>\n```\n\n`<br>`',
    'ordinary lists': '# A\n* b\n* c\n   * d\n\n1. d\n1. e\n\nEnd',
  }
  for (const [name, text] of Object.entries(same))
    it(name, () => {
      const written = reopen(text)
      expect(keepsText(text, written)).toBe(true)
      expect(reopen(written)).toBe(written)
    })

  it('keeps alignment and escaped pipes to the letter', () => {
    const table = reopen(same['a table with alignment, links, code and pipes']!)
    expect(table).toMatch(/\| :-+ \| -+: \| :-+: \|/)
    expect(table).toContain('`a \\| b`')
    expect(table).toContain('[Site](https://x.example/a)')
  })
})

describe('what a cell and a task can hold', () => {
  const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  it('writes a line break in a cell as a space', () => {
    const lines = [{ type: 'text', text: 'one' }, { type: 'hardBreak' }, { type: 'text', text: 'two' }]
    const row = {
      type: 'tableRow',
      content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: lines }] }],
    }
    const written = manager.serialize({ type: 'doc', content: [{ type: 'table', content: [row] }] })
    expect(written).toContain('| one two |')
    expect(written).not.toContain('<br>')
  })
  it('leaves out empty tasks, which would come back as text', () => {
    const task = (content: object) => ({ type: 'taskItem', attrs: { checked: false }, content: [content] })
    const list = { type: 'taskList', content: [task(paragraph('a')), task({ type: 'paragraph' })] }
    expect(manager.serialize({ type: 'doc', content: [list] }).trim()).toBe('- [ ] a')
  })
})

describe('texts it can’t hold', () => {
  it('notices a change only Markdown sees: spaces in code, a deep heading, an escape', () => {
    for (const text of [
      // TipTap reads code in a numbered list with one space too many, and adds another each time.
      '1. one\n   ```sh\n   npm i\n   ```\n2. two',
      '1. Install it\n\n   ```yaml\n   a:\n     b: 1\n   ```\n2. Run it',
      '##### Five\n\nText',
      '````md\n```js\nx\n```\n````\n\nAfter',
      '\\# not a heading',
      '\\- not a list',
      '2024\\. A year',
      'AT&T &copy; 2026',
    ])
      expect(keepsText(text, reopen(text)), text).toBe(false)
  })

  it('never changes a text it opened when something else is edited', () => {
    const corpus = [
      'Intro\n\n1. one\n2. two\n\n- a\n  - b\n\n> quote\n\n```js\nconst a = 1\n```\n\nAsk @jane_doe about snake_case.',
      '| Plan | Price |\n| :--- | ---: |\n| S | 5 |\n\n- [ ] one\n- [x] two',
      'Line one\nline two  \nline three',
    ]
    for (const text of corpus) {
      const opened = manager.parse(text)
      expect(keepsText(text, manager.serialize(opened)), text).toBe(true)
      const edited = manager.serialize({
        ...opened,
        content: [...opened.content!, { type: 'paragraph', content: [{ type: 'text', text: 'Added' }] }],
      })
      expect(keepsText(`${text}\n\nAdded`, edited), text).toBe(true)
    }
  })

  it('notices what the editor itself changes', () => {
    for (const text of ['1. [ ] numbered\n2. [x] tasks', '1. a\n   - [ ] b\n   - [x] c\n2. d', 'Press <kbd>Ctrl</kbd>'])
      expect(keepsText(text, reopen(text)), text).toBe(false)
  })

  it('notices a lost tick, nesting, alignment, cell or tag', () => {
    const table = (delimiter: string, row = '| S | 5 |') => `| Plan | Price |\n${delimiter}\n${row}`
    const plain = table('| --- | --- |')
    for (const [before, after] of [
      ['- [x] Done', '- [ ] Done'],
      ['- [x] Done', '- Done'],
      ['- [x] Done', '- \\[x\\] Done'],
      ['- [ ] a\n  - [ ] b', '- [ ] a\n- [ ] b'],
      ['- a\n  1. b', '- a\n  - b'],
      [table('| --- | ---: |'), plain],
      [table('| :-: | --- |'), table('| :-- | --- |')],
      [table('| --- | --- |', '| S 5 | |'), plain],
      [plain, 'Plan Price\n\nS 5'],
      [`A\n\n${plain}`, 'A'],
      ['a<br>b', 'a&lt;br&gt;b'],
      ['Text <!-- note -->', 'Text note'],
    ])
      expect(keepsText(before!, after!), before).toBe(false)
  })

  it('doesn’t mind another way of writing the same', () => {
    for (const [before, after] of [
      ['# A\n* b\n* c\n\n1. d\n1. e', '# A\n\n- b\n- c\n\n1. d\n2. e'],
      ['See https://x.example/a & <b', 'See [https://x.example/a](https://x.example/a) &amp; &lt;b'],
      ['<https://x.example>', '[https://x.example](https://x.example)'],
      ['a|b\n-|-\n1|2', '\n| a   | b   |\n| --- | --- |\n| 1   | 2   |\n'],
      ['    - code', '```\n- code\n```'],
    ])
      expect(keepsText(before!, after!), before).toBe(true)
  })

  it('stays quick on a hostile text', () => {
    const start = Date.now()
    for (const noise of ['- ', '| ', '`', '> ', '<a ', '|-', '- [ ] a\n', '```\n', '\\|'])
      keepsText(noise.repeat(40_000), noise.repeat(40_000))
    expect(Date.now() - start).toBeLessThan(5000)
  })
})

describe('versions from elsewhere', () => {
  it('shows a teammate’s version, even when it is the same as what was written here before it', () => {
    const owner = textOwner()
    owner.wrote('A')
    expect(owner.isOther('A')).toBe(false)
    expect(owner.isOther('B')).toBe(true)
    // The teammate undoes their change.
    expect(owner.isOther('A')).toBe(true)
  })
})

describe('leaving an article', () => {
  it('asks first when a teammate deleted it while words here weren’t saved', () => {
    expect(leavesNothing({ editable: true, dirty: true, deletedHere: false })).toBe(false)
    expect(leavesNothing({ editable: true, dirty: true, deletedHere: true })).toBe(true)
    expect(leavesNothing({ editable: true, dirty: false, deletedHere: false })).toBe(true)
  })
})
