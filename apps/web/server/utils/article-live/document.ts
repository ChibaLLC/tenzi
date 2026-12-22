import { getSchema, type Extensions, type JSONContent } from '@tiptap/core'
import Code from '@tiptap/extension-code'
import Image from '@tiptap/extension-image'
import { MarkdownManager } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { updateYFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { simpleDiffString } from 'lib0/diff'
import * as Y from 'yjs'
import { ARTICLE_STARTER_KIT, articleExtensions } from '../../../shared/utils/article/editor'
import type { ArticleKind } from '../../../shared/utils/article/live'
import { keepsText } from '../../../shared/utils/article/text'

/** An article as a Yjs document: from Markdown, back to Markdown, and with changes made to the Markdown elsewhere. */
export interface ArticleText {
  title: string
  body: string
}

/** The rules of the browser's editor (app/components/article/TextEditor.vue): what one allows, the other must. */
const extensions: Extensions = [
  StarterKit.configure({ ...ARTICLE_STARTER_KIT, undoRedo: false, code: false }),
  Code.extend({ excludes: 'code' }),
  Image,
  ...articleExtensions,
]
let tools: { schema: ReturnType<typeof getSchema>; markdown: MarkdownManager } | undefined
function editor() {
  tools ??= {
    schema: getSchema(extensions),
    markdown: new MarkdownManager({ markedOptions: { gfm: true }, extensions }),
  }
  return tools
}

/** The editor adds an empty line at the end, to have somewhere to write. It isn't part of the text. */
const isBlank = (node: JSONContent | undefined) => node?.type === 'paragraph' && !node.content?.length

function parse(body: string) {
  const { schema, markdown } = editor()
  const doc = markdown.parse(body)
  const blocks = doc.content ?? []
  if (!blocks.length || blocks.at(-1)!.type !== 'paragraph') blocks.push({ type: 'paragraph' })
  const node = schema.nodeFromJSON({ type: 'doc', content: blocks })
  node.check()
  return node
}
function write(doc: JSONContent) {
  const blocks = [...(doc.content ?? [])]
  while (isBlank(blocks.at(-1))) blocks.pop()
  return blocks.length ? editor().markdown.serialize({ ...doc, content: blocks }) : ''
}

/**
 * Whether a text can be read as Markdown in a moment. Marks that are never closed (`*a *a *a`), and thousands of tiny
 * blocks or quotes inside each other, take the reader minutes. In a browser that is one person's tab; here everyone
 * would wait. Ordinary text of the greatest length is far below these limits.
 */
function quickToRead(body: string) {
  // Quotes inside quotes, and addresses that go on and on.
  if (/^[ \t]*(?:>[ \t]*){30}/m.test(body) || /\S{10000}/.test(body)) return false
  let blocks = 0
  // Marks are matched within a block or a list item, so the work is about its marks times its length.
  let work = 0
  let [marks, length] = [0, 0]
  let last = ''
  for (const line of body.split('\n')) {
    // What the line starts with: nothing, text, or the sign of a list, a heading, a quote, code, a rule or a table.
    const kind = /^\s*$/.test(line)
      ? ''
      : (/^\s*(\d{1,9}[.)] |[-+*#=_>`~|])/.exec(line)?.[1]?.replace(/\d+/, '1') ?? 'a')
    if (kind && (kind !== last || /[#=_`~]/.test(kind) || /^[\s*-]+$/.test(line))) blocks++
    if (!kind || '-+*'.includes(kind)) {
      work += marks * length
      marks = length = 0
    }
    marks += line.match(/[*_~`[\]<!&\\]/g)?.length ?? 0
    length += line.length + 1
    last = kind
  }
  return blocks < 4000 && work + marks * length < 12_000_000
}

/** `plain` when opening the text in the editor would change it, or take too long. */
export function articleKind(body: string): ArticleKind {
  try {
    if (!quickToRead(body)) return 'plain'
    return keepsText(body, write(parse(body).toJSON())) ? 'rich' : 'plain'
  } catch {
    return 'plain'
  }
}

function writeText(text: Y.Text, next: string) {
  const { index, remove, insert } = simpleDiffString(text.toString(), next)
  if (remove) text.delete(index, remove)
  if (insert) text.insert(index, insert)
}
function fill(doc: Y.Doc, kind: ArticleKind, { title, body }: ArticleText) {
  doc.transact(() => {
    writeText(doc.getText('title'), title)
    if (kind === 'plain') writeText(doc.getText('markdown'), body)
    else updateYFragment(doc, doc.getXmlFragment('text'), parse(body), { mapping: new Map(), isOMark: new Map() })
  })
}

export function newArticleDoc(kind: ArticleKind, text: ArticleText) {
  const doc = new Y.Doc()
  fill(doc, kind, text)
  return doc
}

export function openArticleDoc(state: Uint8Array) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, state)
  return doc
}

/**
 * What the editor can show of a node, or null. Two changes that were fine by themselves can be nonsense together, such
 * as a list whose items were each deleted by somebody else. Browsers drop such a node, and so does this.
 */
function shown(node: JSONContent): JSONContent | null {
  const { schema } = editor()
  const content = node.content?.flatMap((child) => shown(child) ?? [])
  const next = content ? { ...node, content } : node
  try {
    schema.nodeFromJSON(next).check()
    return next
  } catch {
    return null
  }
}

export function readArticleDoc(doc: Y.Doc, kind: ArticleKind): ArticleText {
  const title = doc.getText('title').toString().trim()
  if (kind === 'plain') return { title, body: doc.getText('markdown').toString() }
  const node = yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('text')) as JSONContent
  try {
    editor().schema.nodeFromJSON(node).check()
    return { title, body: write(node) }
  } catch {
    return { title, body: write(shown(node) ?? { type: 'doc' }) }
  }
}

/** Every row as wide as the table, the first one its header, and a column aligned as its header. Null: nothing to do. */
function repairedTable(table: JSONContent): JSONContent | null {
  const rows = table.content ?? []
  const widthOf = (row: JSONContent) => (row.content ?? []).findLastIndex((cell) => !isBlank(cell.content?.[0])) + 1
  const width = Math.max(1, rows[0]?.content?.length ?? 0, ...rows.map(widthOf))
  const aligns = Array.from({ length: width }, (_, at) => rows[0]?.content?.[at]?.attrs?.align ?? null)
  let changed = false
  const content = rows.map((row, rowIndex) => {
    const type = rowIndex ? 'tableCell' : 'tableHeader'
    if (row.content?.length !== width) changed = true
    const cells = aligns.map((align, at) => {
      const cell = row.content?.[at] ?? { type, content: [{ type: 'paragraph' }] }
      if (cell.type === type && (cell.attrs?.align ?? null) === align) return cell
      changed = true
      return { ...cell, type, attrs: { ...cell.attrs, align } }
    })
    return { ...row, content: cells }
  })
  return changed ? { ...table, content } : null
}

/**
 * Puts tables right that two people changed while apart: a row from one of them lacks the column of the other. `from`
 * is the origin of the change this makes.
 */
export function repairTables(doc: Y.Doc, from: unknown) {
  const fragment = doc.getXmlFragment('text')
  let changed = false
  const visit = (node: JSONContent): JSONContent => {
    const table = node.type === 'table' ? repairedTable(node) : null
    if (table) changed = true
    return table ?? (node.content ? { ...node, content: node.content.map(visit) } : node)
  }
  const next = visit(yXmlFragmentToProsemirrorJSON(fragment) as JSONContent)
  if (!changed) return
  const whole = shown(next)
  if (!whole) return
  const node = editor().schema.nodeFromJSON(whole)
  doc.transact(() => updateYFragment(doc, fragment, node, { mapping: new Map(), isOMark: new Map() }), from)
}

/**
 * The change that turns the text `state` holds into `text`, for a document that went on from `state`. Both are kept:
 * what was written elsewhere, and what was written since. Null when this kind of document can't hold the text.
 */
export function outsideChange(state: Uint8Array, kind: ArticleKind, text: ArticleText) {
  if (kind === 'rich' && articleKind(text.body) === 'plain') return null
  const doc = openArticleDoc(state)
  const before = Y.encodeStateVector(doc)
  fill(doc, kind, text)
  return { state: Y.encodeStateAsUpdate(doc), update: Y.encodeStateAsUpdate(doc, before) }
}
