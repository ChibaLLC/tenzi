<script setup lang="ts">
/**
 * Chat button and popover.
 *  - People outside the team (external accounts, guests, visitors without an account): "Chat with support". A visitor
 *    gets a guest session on their first message and keeps the conversation if they register later.
 *  - The team: direct messages with teammates. Customer chats live under Chats in the sidebar (/conversations).
 * Other code opens it with `openSupportChat(id?)`.
 */
/** `floating`: round button in the corner (sign-in and public pages). `inline`: icon button for the app's top bar. */
const props = withDefaults(defineProps<{ variant?: 'floating' | 'inline' }>(), { variant: 'floating' })

const { internal } = useAccess()
const open = useState<boolean>('support-chat-open', () => false)
const target = useState<number | null>('support-chat-target', () => null)
const supportView = ref<'thread' | 'new' | 'list'>('thread')

function ping() {
  new Audio('/notification.mp3').play().catch(() => {})
}

const chat = useSupportChat({
  isViewing: (id) => open.value && !internal.value && supportView.value === 'thread' && chat.active.value?.id === id,
  onIncoming: () => !open.value && ping(),
})
const dm = useDirectChats({
  isViewing: (chatId) => open.value && internal.value && dm.activeId.value === chatId,
  onIncoming: ping,
})
// Direct messages only, for the team: unread customer chats have their own badge on Chats in the sidebar.
const badge = computed(() => (internal.value ? dm.unread.value : chat.unread.value))

/** Picks what to show when the popover opens: a requested conversation, the latest one, or the start screen. */
async function prepare() {
  const id = target.value
  target.value = null
  if (internal.value) {
    if (id) {
      open.value = false
      await navigateTo(`/conversations?c=${id}`)
    }
    return
  }
  if (!chat.loaded.value) await chat.load()
  if (id) {
    supportView.value = 'thread'
    await chat.open(id)
    return
  }
  if (chat.active.value) {
    supportView.value = 'thread'
    if (chat.active.value.unread) chat.markRead(chat.active.value.id)
    return
  }
  const latest = chat.latest.value
  if (latest && latest.status === 'open') {
    supportView.value = 'thread'
    await chat.open(latest.id)
  } else {
    supportView.value = 'new'
  }
}

watch(open, (value) => value && prepare(), { immediate: true })

// Notification links for customers point at `?chat=<id>`: open that conversation and tidy the URL.
const route = useRoute()
watch(
  () => route.query.chat,
  (value) => {
    const id = Number(Array.isArray(value) ? value[0] : value)
    if (!Number.isInteger(id) || id <= 0) return
    target.value = id
    open.value = true
    const { chat: _chat, ...rest } = route.query
    navigateTo({ query: rest }, { replace: true })
  },
  { immediate: true },
)
// Opened again from elsewhere while already open (e.g. a different conversation).
watch(target, (id) => id && open.value && prepare())
</script>

<template>
  <div :class="props.variant === 'floating' ? 'fixed right-4 bottom-4 z-50 sm:right-6 sm:bottom-6' : 'contents'">
    <UPopover
      v-model:open="open"
      :content="props.variant === 'floating' ? { side: 'top', align: 'end', sideOffset: 12 } : { side: 'bottom', align: 'end', sideOffset: 8 }"
      :ui="{ content: 'w-[calc(100vw-2rem)] sm:w-96 p-0 overflow-hidden' }"
    >
      <UChip v-if="props.variant === 'floating'" :show="badge > 0" :text="badge" color="error" size="3xl">
        <UButton square class="size-13 justify-center rounded-full shadow-lg" :aria-label="internal ? 'Direct messages' : 'Chat with support'">
          <UIcon v-if="open" name="i-lucide-x" class="size-6" />
          <ChatMark v-else class="size-7" />
        </UButton>
      </UChip>
      <UTooltip v-else :text="internal ? 'Direct messages' : 'Chat with support'">
        <UButton
          color="neutral"
          variant="ghost"
          square
          :aria-label="`${internal ? 'Direct messages' : 'Chat with support'}${badge ? `, ${badge} unread` : ''}`"
          class="max-sm:size-11 max-sm:justify-center"
        >
          <UChip :show="badge > 0" color="primary" inset>
            <UIcon name="i-lucide-message-circle" class="size-5 shrink-0" />
          </UChip>
        </UButton>
      </UTooltip>

      <template #content>
        <div class="flex h-[min(34rem,75vh)] flex-col">
          <!-- Team: direct messages -->
          <template v-if="internal">
            <div class="flex items-center gap-2 border-b border-default px-3 py-2.5">
              <span class="grid size-8 shrink-0 place-items-center rounded-full bg-elevated text-muted">
                <UIcon name="i-lucide-message-circle" class="size-4" />
              </span>
              <p class="text-sm font-semibold text-highlighted">Direct messages</p>
            </div>
            <ChatDirectPanel :dm="dm" />
          </template>

          <!-- Everyone else -->
          <ChatSupportWindow v-else v-model:view="supportView" :chat="chat" />
        </div>
      </template>
    </UPopover>
  </div>
</template>
