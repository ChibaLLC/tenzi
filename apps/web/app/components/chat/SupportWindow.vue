<script setup lang="ts">
/** The customer's chat: a header with their other chats and **New chat**, and the panel under it. */
const props = defineProps<{ chat: SupportChat }>()
const view = defineModel<'thread' | 'new' | 'list'>('view', { required: true })

function startNew() {
  props.chat.close()
  view.value = 'new'
}
// Typical reply time, measured from recent conversations (null until there's enough data).
const { data: overview } = usePublicOverview({ server: false })
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="flex items-center gap-2 border-b border-default px-3 py-2.5">
      <UButton
        v-if="view !== 'thread' && chat.active.value"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Back to the chat"
        @click="view = 'thread'"
      />
      <span v-else class="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
        <UIcon name="i-lucide-life-buoy" class="size-4" />
      </span>
      <div class="min-w-0 flex-1">
        <p class="text-sm font-semibold text-highlighted">Chat with support</p>
        <p class="truncate text-xs text-muted">
          {{ view === 'list' ? 'Your chats' : (overview.reply.text ?? 'The team replies as soon as they can') }}
        </p>
      </div>
      <UTooltip v-if="chat.sorted.value.length && view !== 'list'" text="Your chats">
        <UButton
          icon="i-lucide-history"
          color="neutral"
          variant="ghost"
          size="sm"
          square
          aria-label="Your chats"
          @click="view = 'list'"
        />
      </UTooltip>
      <UTooltip v-if="view !== 'new'" text="New chat">
        <UButton
          icon="i-lucide-square-pen"
          color="neutral"
          variant="ghost"
          size="sm"
          square
          aria-label="New chat"
          @click="startNew"
        />
      </UTooltip>
      <slot name="trailing" />
    </div>
    <ChatSupportPanel v-model:view="view" :chat="chat" />
  </div>
</template>
