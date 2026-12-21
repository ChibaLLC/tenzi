<script setup lang="ts">
/**
 * The support chat inside another website's page (public/chat-widget.js opens it in an iframe). Whoever uses it is a
 * guest known by a token, never the person signed in to Tenzi in this browser (app/plugins/embed.client.ts).
 */
definePageMeta({ layout: false })
useSeoMeta({ title: 'Chat with support', robots: 'noindex' })

const route = useRoute()
const colorMode = useColorMode()
const open = ref(false)
// On phones the chat covers the website's button, so it needs a way out of its own.
const fullscreen = ref(false)
const view = ref<'thread' | 'new' | 'list'>('new')
const chat = useSupportChat({
  isViewing: (id) => open.value && view.value === 'thread' && chat.active.value?.id === id,
})

/** The website learns when to show the chat and how many replies are unread, nothing else. */
function tell(tenzi: 'ready' | 'close' | 'chatted' | 'unread', count?: number) {
  if (window.parent !== window) window.parent.postMessage({ tenzi, count }, '*')
}

/** Continues the latest open conversation, or shows the start screen. */
async function show() {
  open.value = true
  if (!chat.loaded.value) await chat.load()
  const current = chat.active.value ?? (chat.latest.value?.status === 'open' ? chat.latest.value : null)
  if (!current) return
  view.value = 'thread'
  if (chat.active.value) await chat.markRead(current.id)
  else await chat.open(current.id)
}

function onMessage(event: MessageEvent) {
  if (event.source !== window.parent) return
  const data = event.data as { tenzi?: unknown; fullscreen?: unknown } | null
  const message = data?.tenzi
  if (message === 'open') {
    fullscreen.value = data?.fullscreen === true
    void show()
  } else if (message === 'close') open.value = false
}
function onKeydown(event: KeyboardEvent) {
  // A picture viewer or menu inside the chat closes first.
  if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"]')) tell('close')
}

onMounted(() => {
  // Once the colour-mode module has restored its own choice, which it does after the page is mounted.
  watch(
    () => colorMode.unknown,
    (unknown) => {
      const theme = route.query.theme
      if (!unknown && (theme === 'light' || theme === 'dark' || theme === 'system')) colorMode.preference = theme
    },
    { immediate: true },
  )
  window.addEventListener('message', onMessage)
  window.addEventListener('keydown', onKeydown)
  watch(chat.unread, (count) => tell('unread', count), { immediate: true })
  watch(
    () => chat.list.value.length > 0,
    (has) => has && tell('chatted'),
    { immediate: true },
  )
  nextTick(() => tell('ready'))
  // Opened on its own, outside a website: just show it.
  if (window.parent === window) void show()
})
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <main aria-label="Chat with support" class="flex h-dvh flex-col overflow-hidden bg-default">
    <ChatSupportWindow v-model:view="view" :chat="chat">
      <template v-if="fullscreen" #trailing>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          square
          aria-label="Close chat"
          class="max-sm:size-11 max-sm:justify-center"
          @click="tell('close')"
        />
      </template>
    </ChatSupportWindow>
  </main>
</template>
