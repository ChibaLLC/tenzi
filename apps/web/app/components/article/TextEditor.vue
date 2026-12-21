<script setup lang="ts">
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
}>()
const text = defineModel<string>({ required: true })

// The editor writes Markdown its own way, and rewrites a text as soon as it opens it. That isn't an edit: `text` only
// changes when somebody writes. A text it can't hold without losing something is edited as plain Markdown instead.
const shown = ref(text.value)
const plain = ref(false)
let original = text.value
let untouched: string | null = null
let mine: string | null = null

function settle() {
  const editor = editorOf.value?.editor as (Editor & { getMarkdown: () => string }) | undefined
  if (!editor) return
  untouched = editor.getMarkdown()
  plain.value = !keepsText(original, untouched)
}
function written(value: string) {
  shown.value = value
  if (untouched === null) return
  mine = value === untouched ? original : value
  text.value = mine
}
// Another version from the server.
watch(text, async (value) => {
  if (value === mine || plain.value) return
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

const handlers = {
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
    { kind: 'blockquote', label: 'Quote', icon: 'i-lucide-text-quote' },
    { kind: 'codeBlock', label: 'Code', icon: 'i-lucide-square-code' },
    { kind: 'horizontalRule', label: 'Divider', icon: 'i-lucide-separator-horizontal' },
    { kind: 'file', label: 'Image or file', icon: 'i-lucide-image' },
  ],
] as EditorSuggestionMenuItem<typeof handlers>[][]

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
    if (!editor || untouched !== null) return
    if (editor.isInitialized) settle()
    else editor.on('create', settle)
  },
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
defineExpose({
  focus: () => (plain.value ? area.value?.textareaRef?.focus() : editorOf.value?.editor?.commands.focus('start')),
})
</script>

<template>
  <div v-if="plain">
    <UTextarea
      ref="area"
      v-model="text"
      autoresize
      :rows="12"
      variant="none"
      aria-label="Text"
      aria-describedby="plain-text"
      class="w-full"
      :ui="{ base: 'p-0 font-mono text-sm leading-6 resize-none' }"
    />
    <p id="plain-text" class="mt-4 text-sm text-muted">
      Shown as Markdown, because it has something the editor can’t show, such as a table.
    </p>
  </div>
  <div v-else @paste.capture="onPaste" @drop.capture="onDrop">
    <input ref="picker" type="file" multiple class="hidden" tabindex="-1" aria-hidden="true" @change="chosen" />
    <UEditor
      ref="field"
      v-slot="{ editor }"
      :model-value="shown"
      content-type="markdown"
      placeholder="Write, or press / for headings, lists and images"
      :starter-kit="{ underline: false, heading: { levels: [1, 2, 3, 4] } }"
      :mention="false"
      :handlers="handlers"
      aria-label="Text"
      aria-multiline="true"
      role="textbox"
      class="article-text min-h-64 w-full"
      :ui="{ base: 'px-0 sm:px-0 min-h-64 [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base' }"
      @update:model-value="(value) => written(String(value))"
    >
      <UEditorToolbar :editor="editor" :items="marks" layout="bubble" aria-label="Format" />
      <UEditorSuggestionMenu :editor="editor" :items="blocks" />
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
