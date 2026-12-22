import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  articleKind,
  newArticleDoc,
  openArticleDoc,
  outsideChange,
  readArticleDoc,
} from '../../server/utils/article-live/document'
import { keepsText } from '../../shared/utils/article/text'

const TEXT =
  '# Hi\n\nSome **bold** `code` and [link](https://x.example).\n\n- [x] a\n  - [ ] b\n\n| A | B |\n| :- | -: |\n| 1 | 2 |\n\n![pic](/files/1/a.png)'
const state = (doc: Y.Doc) => Y.encodeStateAsUpdate(doc)

describe('an article as a shared document', () => {
  it('comes back as the same text', () => {
    expect(articleKind(TEXT)).toBe('rich')
    const { title, body } = readArticleDoc(newArticleDoc('rich', { title: 'T', body: TEXT }), 'rich')
    expect(title).toBe('T')
    expect(keepsText(TEXT, body)).toBe(true)
    expect(readArticleDoc(newArticleDoc('rich', { title: '', body: '' }), 'rich').body).toBe('')
  })
  it('stays as it is written when the editor can’t hold it', () => {
    const html = 'Press <kbd>Ctrl</kbd>\n\n1. [ ] a'
    expect(articleKind(html)).toBe('plain')
    expect(readArticleDoc(newArticleDoc('plain', { title: 'T', body: html }), 'plain').body).toBe(html)
  })
  it.each(['rich', 'plain'] as const)('merges a change from elsewhere with what is being written (%s)', (kind) => {
    const body = 'One\n\nTwo\n\nThree'
    const saved = state(newArticleDoc(kind, { title: 'Title', body }))
    const live = openArticleDoc(saved)
    // Somebody writes in the last paragraph…
    if (kind === 'plain') live.getText('markdown').insert(body.length, ' live')
    else ((live.getXmlFragment('text').get(2) as Y.XmlElement).get(0) as Y.XmlText).insert(5, ' live')
    // …while the first one changes through the API.
    const change = outsideChange(saved, kind, { title: 'New title', body: 'One API\n\nTwo\n\nThree' })!
    Y.applyUpdate(live, change.update)
    expect(readArticleDoc(live, kind)).toEqual({ title: 'New title', body: 'One API\n\nTwo\n\nThree live' })
    expect(readArticleDoc(openArticleDoc(change.state), kind).body).toBe('One API\n\nTwo\n\nThree')
  })
  it('says when a change can’t be merged', () => {
    const saved = state(newArticleDoc('rich', { title: '', body: 'a' }))
    expect(outsideChange(saved, 'rich', { title: '', body: '<b>a</b>' })).toBeNull()
  })
})

describe('texts that would keep the server busy', () => {
  const hostile = ['*a ', '[', '`', '```\n', '> ', '*a\n\n', 'w\n\n', '# a\n', '---\n', '- a\n+ a\n', 'www.', 'a@a.']
  it('are written as plain Markdown, without reading them first', () => {
    const start = Date.now()
    for (const noise of hostile) expect(articleKind(noise.repeat(200_000 / noise.length)), noise).toBe('plain')
    // Reading any one of them takes from many seconds to hours.
    expect(Date.now() - start).toBeLessThan(5000)
  })
  it('leaves long ordinary articles in the editor', () => {
    const page =
      '## Part\n\nOpen **Settings** > **Integrations** and press [Add](https://tickets.example.com/a). *Wait* for `ok`.\n\n' +
      '- One **thing**\n- Two\n  - Deep\n\n```\ncode\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n'
    expect(articleKind(page.repeat(500))).toBe('rich')
  }, 20_000)
})
