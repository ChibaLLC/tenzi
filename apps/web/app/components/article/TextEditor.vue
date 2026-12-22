<script setup lang="ts">
import type { Editor as CoreEditor } from '@tiptap/core'
import { Collaboration } from '@tiptap/extension-collaboration'
import { selectedRect } from '@tiptap/pm/tables'
import { ARTICLE_STARTER_KIT, articleExtensions, textOwner } from '#shared/utils/article/editor'
import { keepsText } from '#shared/utils/article/text'
import type { EditorCustomHandlers, EditorSuggestionMenuItem, EditorToolbarItem } from '@nuxt/ui'

// The editor's own type, without depending on the package it comes from.
type Editor = Parameters<EditorCustomHandlers[string]['execute']>[0]

/**
 * The text of an article: `/` opens the blocks, `@` the people on the team, and the handle beside a block moves it.
 * Pictures are pasted, dropped or chosen; `upload` stores one and answers with its address.
 */
const props = defineProps<{
  people: PublicUser[]
  upload: (file: File) => Promise<{ url: string; name: string } | null>
  /** Written with others: the text is in its document, and the model isn't used. */
  live?: ArticleLive
}>()
const text = defineModel<string>({ required: true })

// The editor writes Markdown its own way, and rewrites a text as soon as it opens it. That isn't an edit: `text` only
// changes when somebody writes. A text it can't hold without losing something is edited as plain Markdown instead.
const shown = ref(text.value)
const plain = ref(props.live?.state.kind === 'plain')
let original = text.value
let untouched: string | null = null
const owner = textOwner()

function settle() {
  const editor = editorOf.value?.editor as (Editor & { getMarkdown: () => string }) | undefined
  if (!editor) return
  untouched = editor.getMarkdown()
  plain.value = !keepsText(original, untouched)
}
function written(value: string) {
  shown.value = value
  if (untouched === null) return
  const mine = value === untouched ? original : value
  owner.wrote(mine)
  text.value = mine
}
// Another version from the server.
watch(text, async (value) => {
  if (props.live || !owner.isOther(value) || plain.value) return
  untouched = null
  original = value
  shown.value = value
  await nextTick()
  settle()
})

const picker = useTemplateRef<HTMLInputElement>('picker')
let choosingFor: Editor | null = null

async function insertFiles(editor: Editor, files: File[]) {
  for (const file of files) {
    const stored = await props.upload(file)
    if (!stored) continue
    if (file.type.startsWith('image/')) editor.chain().focus().setImage({ src: stored.url, alt: stored.name }).run()
    else {
      const link = { type: 'text', text: stored.name, marks: [{ type: 'link', attrs: { href: stored.url } }] }
      editor
        .chain()
        .focus()
        .insertContent([link, { type: 'text', text: ' ' }])
        .run()
    }
  }
}
function chosen(event: Event) {
  const input = event.target as HTMLInputElement
  if (choosingFor && input.files?.length) insertFiles(choosingFor, [...input.files])
  input.value = ''
}

// What can be done to a table, from the bar above it or by typing `/` in a cell.
const command = (run: (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>, allowed = inTable) => ({
  canExecute: allowed,
  execute: (editor: Editor) => run(editor.chain().focus()),
  isActive: () => false,
})
function inTable(editor: Editor) {
  return editor.isActive('table')
}
/** A table keeps its header and at least one column. */
const hasMore = (side: 'height' | 'width') => (editor: Editor) =>
  inTable(editor) && selectedRect(editor.state).map[side] > 1

const handlers = {
  table: command(
    (chain) => chain.insertTable({ rows: 3, cols: 2 }),
    (editor) => !inTable(editor),
  ),
  rowAbove: command((chain) => chain.addRowBefore()),
  rowBelow: command((chain) => chain.addRowAfter()),
  columnLeft: command((chain) => chain.addColumnBefore()),
  columnRight: command((chain) => chain.addColumnAfter()),
  deleteRow: command((chain) => chain.deleteRow(), hasMore('height')),
  deleteColumn: command((chain) => chain.deleteColumn(), hasMore('width')),
  deleteTable: command((chain) => chain.deleteTable()),
  file: {
    canExecute: () => true,
    execute: (editor: Editor) => {
      choosingFor = editor
      picker.value?.click()
      return editor.chain().focus()
    },
    isActive: () => false,
  },
  person: {
    canExecute: () => true,
    execute: (editor: Editor, item?: { handle?: string }) => editor.chain().focus().insertContent(`@${item?.handle} `),
    isActive: () => false,
  },
} satisfies EditorCustomHandlers

const blocks = [
  [
    { type: 'label', label: 'Text' },
    { kind: 'paragraph', label: 'Text', icon: 'i-lucide-type' },
    { kind: 'heading', level: 2, label: 'Heading', icon: 'i-lucide-heading-2' },
    { kind: 'heading', level: 3, label: 'Small heading', icon: 'i-lucide-heading-3' },
  ],
  [
    { type: 'label', label: 'Blocks' },
    { kind: 'bulletList', label: 'Bulleted list', icon: 'i-lucide-list' },
    { kind: 'orderedList', label: 'Numbered list', icon: 'i-lucide-list-ordered' },
    { kind: 'taskList', label: 'Task list', icon: 'i-lucide-list-checks' },
    { kind: 'table', label: 'Table', icon: 'i-lucide-table' },
    { kind: 'blockquote', label: 'Quote', icon: 'i-lucide-text-quote' },
    { kind: 'codeBlock', label: 'Code', icon: 'i-lucide-square-code' },
    { kind: 'horizontalRule', label: 'Divider', icon: 'i-lucide-separator-horizontal' },
    { kind: 'file', label: 'Image or file', icon: 'i-lucide-image' },
  ],
] as EditorSuggestionMenuItem<typeof handlers>[][]

const tableBlocks = [
  [
    { type: 'label', label: 'Table' },
    { kind: 'rowAbove', label: 'Row above', icon: 'i-lucide-between-horizontal-end' },
    { kind: 'rowBelow', label: 'Row below', icon: 'i-lucide-between-horizontal-start' },
    { kind: 'columnLeft', label: 'Column on the left', icon: 'i-lucide-between-vertical-end' },
    { kind: 'columnRight', label: 'Column on the right', icon: 'i-lucide-between-vertical-start' },
  ],
  [
    { kind: 'deleteRow', label: 'Delete row', icon: 'i-lucide-rows-3' },
    { kind: 'deleteColumn', label: 'Delete column', icon: 'i-lucide-columns-3' },
    { kind: 'deleteTable', label: 'Delete table', icon: 'i-lucide-trash-2' },
  ],
] as EditorSuggestionMenuItem<typeof handlers>[][]
const button = (kind: string, icon: string, text: string) => ({ kind, icon, tooltip: { text } })
const tableBar = [
  [
    button('rowBelow', 'i-lucide-between-horizontal-start', 'Add a row'),
    button('columnRight', 'i-lucide-between-vertical-start', 'Add a column'),
  ],
  [
    {
      icon: 'i-lucide-ellipsis',
      'aria-label': 'More for this table',
      content: { align: 'end' },
      items: tableBlocks.map((group) => group.filter((item) => item.type !== 'label')),
    },
  ],
] as EditorToolbarItem<typeof handlers>[][]
const writingInTable = ref(false)
const showTableBar = ({ editor }: { editor: CoreEditor }) => editor.isFocused && editor.isActive('table')
/** The bar stays at the table, rather than following the words. */
function tablePlace(editor: Editor) {
  const at = editor.view.domAtPos(editor.state.selection.from).node
  const table = (at instanceof Element ? at : at.parentElement)?.closest('.tableWrapper')
  return table ? { getBoundingClientRect: () => table.getBoundingClientRect() } : null
}

const people = computed(
  () =>
    props.people
      .filter((person) => person.username)
      .map((person) => ({
        kind: 'person',
        label: person.name,
        description: `@${person.username}`,
        handle: person.username,
      })) as EditorSuggestionMenuItem<typeof handlers>[],
)

const marks = [
  [
    { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold', 'aria-label': 'Bold' },
    { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic', 'aria-label': 'Italic' },
    { kind: 'mark', mark: 'strike', icon: 'i-lucide-strikethrough', 'aria-label': 'Strikethrough' },
    { kind: 'mark', mark: 'code', icon: 'i-lucide-code', 'aria-label': 'Code' },
    { kind: 'link', icon: 'i-lucide-link', 'aria-label': 'Link' },
  ],
] as EditorToolbarItem<typeof handlers>[][]

const editorOf = useTemplateRef<{ editor: Editor | undefined }>('field')
watch(
  () => editorOf.value?.editor,
  (editor) => {
    if (!editor) return
    editor.on('transaction', () => (writingInTable.value = inTable(editor)))
    if (props.live || untouched !== null) return
    if (editor.isInitialized) settle()
    else editor.on('create', settle)
  },
)
// Together: the document, everyone's cursor, and an undo of one's own.
const extensions = props.live
  ? [
      ...articleExtensions,
      Collaboration.configure({ document: props.live.doc, field: 'text' }),
      articleCursors(props.live.awareness),
    ]
  : articleExtensions
const shared = useSharedText(
  () => (props.live && plain.value ? props.live.doc.getText('markdown') : null),
  () => area.value?.textareaRef,
)

const area = useTemplateRef<{ textareaRef: HTMLTextAreaElement | null }>('area')
const files = (list: FileList | undefined | null) => [...(list ?? [])]
function onPaste(event: ClipboardEvent) {
  const pasted = files(event.clipboardData?.files)
  // Text copied from a document often comes with a picture of itself: the text wins.
  if (!pasted.length || event.clipboardData?.types.includes('text/plain') || !editorOf.value?.editor) return
  event.preventDefault()
  event.stopPropagation()
  insertFiles(editorOf.value.editor, pasted)
}
function onDrop(event: DragEvent) {
  const dropped = files(event.dataTransfer?.files)
  if (!dropped.length || !editorOf.value?.editor) return
  event.preventDefault()
  event.stopPropagation()
  insertFiles(editorOf.value.editor, dropped)
}
/** Headings, tables and tasks as the help centre shows them. */
const LOOK = [
  'px-0 sm:px-0 min-h-64 [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base',
  '[&_.tableWrapper]:my-3 [&_.tableWrapper]:overflow-x-auto [&_table]:w-full',
  '[&_:is(td,th)]:relative [&_:is(td,th)]:min-w-28 [&_:is(td,th)]:border [&_:is(td,th)]:border-muted [&_:is(td,th)]:px-4 [&_:is(td,th)]:py-3 [&_:is(td,th)]:text-start [&_:is(td,th)]:align-top [&_:is(td,th)]:text-sm',
  '[&_th]:bg-muted/50 [&_th]:font-semibold [&_:is(td,th)_p]:my-0 [&_:is(td,th)_p]:leading-6 [&_.selectedCell]:bg-primary/10',
  '[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:ps-0 [&_[data-type=taskList]>li]:flex [&_[data-type=taskList]>li]:items-start [&_[data-type=taskList]>li]:gap-2 [&_[data-type=taskList]>li]:ps-0',
  '[&_[data-type=taskList]>li>label]:flex [&_[data-type=taskList]>li>label]:h-7 [&_[data-type=taskList]>li>label]:min-w-6 [&_[data-type=taskList]>li>label]:items-center [&_[data-type=taskList]>li_input]:size-4 [&_[data-type=taskList]>li_input]:accent-(--ui-primary)',
  '[&_[data-type=taskList]>li>div]:min-w-0 [&_[data-type=taskList]>li>div]:flex-1 [&_[data-type=taskList]>li_p]:my-0',
].join(' ')

defineExpose({
  markdown: () =>
    plain.value
      ? shared.value.value
      : (editorOf.value?.editor as (Editor & { getMarkdown: () => string }) | undefined)?.getMarkdown(),
  focus: () => (plain.value ? area.value?.textareaRef?.focus() : editorOf.value?.editor?.commands.focus('start')),
})
</script>

<template>
  <div v-if="plain">
    <UTextarea
      ref="area"
      :model-value="live ? shared.value.value : text"
      autoresize
      :rows="12"
      variant="none"
      aria-label="Text"
      aria-describedby="plain-text"
      class="w-full"
      :ui="{ base: 'p-0 font-mono text-sm leading-6 resize-none' }"
      @update:model-value="(value) => (live ? shared.write(String(value)) : (text = String(value)))"
      @keydown="shared.onKeydown"
    />
    <p id="plain-text" class="mt-4 text-sm text-muted">
      Shown as Markdown, because it has something the editor can’t show, such as HTML.
    </p>
  </div>
  <div v-else @paste.capture="onPaste" @drop.capture="onDrop">
    <input ref="picker" type="file" multiple class="hidden" tabindex="-1" aria-hidden="true" @change="chosen" />
    <UEditor
      ref="field"
      v-slot="{ editor }"
      :model-value="live ? undefined : shown"
      content-type="markdown"
      placeholder="Write, or press / for headings, lists and images"
      :starter-kit="live ? { ...ARTICLE_STARTER_KIT, undoRedo: false } : ARTICLE_STARTER_KIT"
      :mention="false"
      :extensions="extensions"
      :handlers="handlers"
      aria-label="Text"
      aria-multiline="true"
      role="textbox"
      class="article-text min-h-64 w-full"
      :ui="{ base: LOOK }"
      @update:model-value="(value) => live || written(String(value))"
    >
      <UEditorToolbar :editor="editor" :items="marks" layout="bubble" aria-label="Format" />
      <UEditorToolbar
        :editor="editor"
        :items="tableBar"
        layout="bubble"
        plugin-key="table"
        :should-show="showTableBar"
        :get-referenced-virtual-element="() => tablePlace(editor)"
        :options="{ placement: 'top-end' }"
        role="group"
        aria-label="Table"
        :ui="{ base: 'max-lg:[&_button]:size-11 max-lg:[&_button]:justify-center' }"
      />
      <UEditorSuggestionMenu :editor="editor" :items="writingInTable ? tableBlocks : blocks" />
      <UEditorSuggestionMenu
        :editor="editor"
        :items="people"
        char="@"
        plugin-key="people"
        :filter-fields="['label', 'description']"
      />
      <UEditorDragHandle :editor="editor" aria-label="Move this block" class="max-lg:hidden" />
    </UEditor>
  </div>
</template>
