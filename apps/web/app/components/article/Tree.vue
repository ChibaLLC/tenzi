<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

/**
 * One level of the knowledge base's list, with the levels inside it. Rows can be dragged onto another row (into it) or
 * between rows; the row's menu does the same without a mouse: Move up, Move down and Move….
 */
const props = defineProps<{
  nodes: ArticleNode<ArticleItem>[]
  selected: number | null
  editable: boolean
  depth?: number
}>()
const emit = defineEmits<{
  create: [parentId: number]
  move: [id: number]
  remove: [id: number]
  drop: [id: number, target: number, place: ArticleDropPlace]
  shift: [id: number, by: -1 | 1]
}>()

const open = useOpenArticles()
const dragging = useState<number | null>('article-dragging', () => null)
const over = ref<{ id: number; place: ArticleDropPlace } | null>(null)

const isOpen = (id: number) => open.value.includes(id)
function toggle(id: number) {
  open.value = isOpen(id) ? open.value.filter((x) => x !== id) : [...open.value, id]
}

function placeOf(event: DragEvent): ArticleDropPlace {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const at = (event.clientY - box.top) / box.height
  return at < 0.25 ? 'before' : at > 0.75 ? 'after' : 'inside'
}
function onDragStart(event: DragEvent, id: number) {
  dragging.value = id
  event.dataTransfer?.setData('text/plain', String(id))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
function onDragOver(event: DragEvent, id: number) {
  if (dragging.value === null || dragging.value === id) return
  event.preventDefault()
  over.value = { id, place: placeOf(event) }
}
function onDrop(event: DragEvent, id: number) {
  const moved = dragging.value
  const place = placeOf(event)
  over.value = null
  dragging.value = null
  if (moved === null || moved === id) return
  event.preventDefault()
  emit('drop', moved, id, place)
}

const menu = (node: ArticleNode<ArticleItem>, index: number): DropdownMenuItem[][] => [
  [
    { label: 'Add an article inside', icon: 'i-lucide-plus', onSelect: () => emit('create', node.id) },
    {
      label: 'Move up',
      icon: 'i-lucide-arrow-up',
      disabled: index === 0,
      onSelect: () => emit('shift', node.id, -1),
    },
    {
      label: 'Move down',
      icon: 'i-lucide-arrow-down',
      disabled: index === props.nodes.length - 1,
      onSelect: () => emit('shift', node.id, 1),
    },
    { label: 'Move…', icon: 'i-lucide-corner-down-right', onSelect: () => emit('move', node.id) },
  ],
  [{ label: 'Delete…', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => emit('remove', node.id) }],
]
const dropClass = (id: number) =>
  over.value?.id !== id
    ? ''
    : {
        inside: 'bg-accented',
        before: 'shadow-[0_-2px_0_var(--ui-primary)]',
        after: 'shadow-[0_2px_0_var(--ui-primary)]',
      }[over.value.place]
</script>

<template>
  <ul :class="depth ? '' : 'space-y-px'">
    <li v-for="(node, index) in nodes" :key="node.id">
      <div
        class="group flex items-center rounded-md pr-1"
        :class="[selected === node.id ? 'bg-elevated' : 'hover:bg-elevated/60', dropClass(node.id)]"
        :style="{ paddingLeft: `${(depth ?? 0) * 14}px` }"
        :draggable="editable"
        @dragstart.stop="onDragStart($event, node.id)"
        @dragover="onDragOver($event, node.id)"
        @dragleave="over = null"
        @dragend="((over = null), (dragging = null))"
        @drop="onDrop($event, node.id)"
      >
        <button
          v-if="node.children.length"
          type="button"
          class="grid size-7 shrink-0 place-items-center rounded text-dimmed hover:text-highlighted max-lg:size-11"
          :aria-expanded="isOpen(node.id)"
          :aria-label="`${isOpen(node.id) ? 'Fold' : 'Unfold'} ${node.title || 'Untitled'}`"
          @click="toggle(node.id)"
        >
          <UIcon :name="isOpen(node.id) ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="size-4" />
        </button>
        <span v-else class="w-7 shrink-0 max-lg:w-11" />
        <NuxtLink
          :to="`/articles/${node.id}`"
          draggable="false"
          class="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-[13.5px] max-lg:min-h-11"
          :class="selected === node.id ? 'font-medium text-highlighted' : 'text-default'"
          :aria-current="selected === node.id ? 'page' : undefined"
        >
          <span class="truncate" :class="!node.title && 'text-muted'">{{ node.title || 'Untitled' }}</span>
          <UIcon
            v-if="node.published"
            name="i-lucide-globe"
            class="size-3.5 shrink-0 text-dimmed"
            role="img"
            :aria-label="node.changed ? 'Published, with changes that aren’t' : 'Published'"
          />
        </NuxtLink>
        <UDropdownMenu v-if="editable" :items="menu(node, index)" :content="{ align: 'start' }">
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="xs"
            class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 max-lg:size-11 max-lg:justify-center max-lg:opacity-100"
            :aria-label="`Actions for ${node.title || 'Untitled'}`"
          />
        </UDropdownMenu>
      </div>
      <ArticleTree
        v-if="node.children.length && isOpen(node.id)"
        :nodes="node.children"
        :selected="selected"
        :editable="editable"
        :depth="(depth ?? 0) + 1"
        @create="(id) => emit('create', id)"
        @move="(id) => emit('move', id)"
        @remove="(id) => emit('remove', id)"
        @drop="(id, target, place) => emit('drop', id, target, place)"
        @shift="(id, by) => emit('shift', id, by)"
      />
    </li>
  </ul>
</template>
