import { Extension, type JSONContent } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { renderTableToMarkdown, Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { Plugin } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'

/**
 * Tables and task lists for the article editor. A Markdown table is simpler than an HTML one: its first row is the
 * header, a cell is one line of text, a column has one alignment, and no cells are merged. The editor only allows such
 * tables, so what is written is what is saved.
 */
const singleCell = { default: 1, parseHTML: () => 1, renderHTML: () => ({}) }
const cell = {
  content: 'paragraph',
  addAttributes(this: { parent?: (() => object) | null }) {
    return { ...this.parent?.(), colspan: singleCell, rowspan: singleCell }
  },
}

/** A line break in a cell can't be written in Markdown: it becomes a space. */
function onOneLine(node: JSONContent): JSONContent {
  if (node.type === 'hardBreak') return { type: 'text', text: ' ' }
  return node.content ? { ...node, content: node.content.map(onOneLine) } : node
}

const ArticleTable = Table.extend({
  renderMarkdown: (node, helpers) => renderTableToMarkdown(onOneLine(node), helpers),
  addKeyboardShortcuts() {
    const inTable = () => this.editor.isActive('table')
    return {
      ...this.parent?.(),
      // A cell is one line, so these can't start another.
      Enter: () => inTable() && this.editor.commands.goToNextCell(),
      'Shift-Enter': inTable,
      'Mod-Enter': inTable,
    }
  },
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), new Plugin({ appendTransaction: markdownTables })].map(repairsOwnChanges)
  },
})

/**
 * Tables are put right after every change. When two people changed one table while apart, each browser would do so, and
 * add the missing cells twice. So browsers only look after their own changes, and the server after merged ones
 * (server/utils/article-live/document.ts).
 */
function repairsOwnChanges(plugin: Plugin) {
  const repair = plugin.spec.appendTransaction
  if (!repair) return plugin
  return new Plugin({
    ...plugin.spec,
    appendTransaction: (transactions, before, state) =>
      transactions.every((tr) => tr.getMeta(ySyncPluginKey)?.isChangeOrigin || !tr.docChanged)
        ? null
        : repair.call(plugin, transactions, before, state),
  })
}

/** After any change: the first row is the header, the others aren't, and a column is aligned as its header. */
const markdownTables: NonNullable<Plugin['spec']['appendTransaction']> = (transactions, _before, state) => {
  if (!transactions.some((tr) => tr.docChanged)) return null
  const { tableHeader, tableCell } = state.schema.nodes
  const tr = state.tr
  state.doc.descendants((table, start) => {
    if (table.type.name !== 'table') return true
    table.forEach((row, rowStart, rowIndex) => {
      row.forEach((node, cellStart, column) => {
        const type = rowIndex ? tableCell! : tableHeader!
        const align = table.firstChild!.maybeChild(column)?.attrs.align ?? null
        if (node.type === type && node.attrs.align === align) return
        tr.setNodeMarkup(start + rowStart + cellStart + 2, type, { ...node.attrs, align })
      })
    })
    return false
  })
  return tr.docChanged ? tr : null
}

const ArticleTask = TaskItem.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      'Mod-Enter': () =>
        this.editor.isActive('taskItem') &&
        this.editor.commands.updateAttributes('taskItem', {
          checked: !this.editor.getAttributes('taskItem').checked,
        }),
    }
  },
}).configure({ nested: true, a11y: { checkboxLabel: (node) => node.firstChild?.textContent || 'Task' } })

const isEmpty = (item: JSONContent) => item.content?.length === 1 && !item.content[0]!.content?.length
const ArticleTasks = TaskList.extend({
  // Markdown has no empty tasks: one would come back as the text "[ ]".
  renderMarkdown: (node, helpers) => helpers.renderChildren(node.content?.filter((item) => !isEmpty(item)) ?? [], '\n'),
})

export const articleExtensions = [
  ArticleTable,
  TableRow,
  TableHeader.extend(cell),
  TableCell.extend(cell),
  ArticleTasks,
  ArticleTask,
] as Extension[]

/** What `UEditor` turns off or on, also for the server, whose rules must be the same (server/utils/article-live). */
export const ARTICLE_STARTER_KIT = { underline: false as const, heading: { levels: [1, 2, 3, 4] as (1 | 2 | 3 | 4)[] } }

/**
 * Tells what the editor wrote from another version of the text, such as a teammate's. Once another version arrives,
 * what was written here is forgotten: the same words coming back later, say when a teammate undoes their change, are
 * another version too, and must be shown.
 */
export function textOwner() {
  let mine: string | null = null
  return {
    wrote(value: string) {
      mine = value
    },
    /** Whether `value` is another version than what the editor last wrote. */
    isOther(value: string) {
      if (value === mine) return false
      mine = null
      return true
    },
  }
}

/**
 * Whether an open article can be left without saving: nothing is unsaved, it can't be changed, or it was deleted from
 * this tab. An article a teammate deleted still has words here that nobody saved: leaving asks first.
 */
export function leavesNothing(article: { editable: boolean; dirty: boolean; deletedHere: boolean }) {
  return !article.editable || !article.dirty || article.deletedHere
}
