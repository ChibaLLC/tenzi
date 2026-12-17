<script setup lang="ts">
const emit = defineEmits<{ navigate: [] }>()
const { items, unread, markRead, markAllRead, refresh, respondToPrompt, applyPromptUpdate } = useNotifications()
await refresh()

const push = usePush()
const toast = useToast()
onMounted(() => push.refresh())
async function enablePush() {
  if (await push.enable()) toast.add({ title: 'Push notifications are on for this browser', color: 'success' })
}

async function open(n: NotificationDTO) {
  await markRead(n.id)
  if (n.link) {
    emit('navigate')
    await navigateTo(n.link)
  }
}

const submittingPrompt = ref<Record<string, string>>({})

function promptStatus(prompt: NotificationPromptDTO) {
  if (prompt.status !== 'pending') return prompt.status
  return new Date(prompt.expiresAt).getTime() <= Date.now() ? 'expired' : 'pending'
}

function optionColor(style?: 'primary' | 'neutral' | 'danger') {
  if (style === 'primary') return 'primary'
  if (style === 'danger') return 'error'
  return 'neutral'
}

function optionVariant(style?: 'primary' | 'neutral' | 'danger') {
  return style === 'primary' || style === 'danger' ? 'solid' : 'outline'
}

async function chooseOption(prompt: NotificationPromptDTO, option: NotificationPromptDTO['options'][number]) {
  if (submittingPrompt.value[prompt.id]) return
  submittingPrompt.value = { ...submittingPrompt.value, [prompt.id]: option.id }
  try {
    await respondToPrompt(prompt.id, option.id)
    toast.add({ title: `Selected: ${option.label}`, color: 'success' })
  } catch (error: unknown) {
    const err = error as { data?: { data?: { prompt?: NotificationPromptDTO }; message?: string }; message?: string }
    const latest = err.data?.data?.prompt
    if (latest) applyPromptUpdate(prompt.id, latest)
    toast.add({
      title: 'Couldn’t send response',
      description: err.data?.message || err.message || 'Check your connection, then try again.',
      color: 'error',
    })
  } finally {
    const { [prompt.id]: _, ...rest } = submittingPrompt.value
    submittingPrompt.value = rest
  }
}

const icons: Record<string, string> = {
  mention: 'i-lucide-at-sign',
  comment: 'i-lucide-message-square',
  ticket: 'i-lucide-ticket',
  message: 'i-lucide-message-circle',
  task: 'i-lucide-square-check-big',
  reminder: 'i-lucide-alarm-clock',
  webhook: 'i-lucide-webhook',
  app: 'i-lucide-blocks',
  automation: 'i-lucide-workflow',
  conversation: 'i-lucide-message-circle',
  monitor: 'i-lucide-activity',
  agent: 'i-lucide-bot',
  paging: 'i-lucide-bell-ring',
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <UAlert
      v-if="
        push.checked.value &&
        push.supported.value &&
        !push.subscribed.value &&
        (push.permission.value !== 'denied' || push.problem.value)
      "
      color="neutral"
      variant="subtle"
      icon="i-lucide-bell-ring"
      title="Get notified when Tenzi is closed"
      :description="push.problem.value || undefined"
      :actions="
        push.permission.value === 'denied' ? [] : [{ label: 'Turn on', loading: push.busy.value, onClick: enablePush }]
      "
    />

    <p v-if="unread > items.length" class="text-xs text-muted">
      Showing the latest {{ items.length }} of {{ unread }} unread.
    </p>
    <div v-if="items.length" class="flex justify-end">
      <UButton
        size="xs"
        color="neutral"
        variant="link"
        icon="i-lucide-check-check"
        label="Mark all as read"
        @click="markAllRead"
      />
    </div>

    <UEmpty
      v-if="!items.length"
      icon="i-lucide-bell-off"
      title="You're all caught up"
      description="New mentions and ticket updates show up here."
    />

    <ul v-else class="divide-y divide-default">
      <li v-for="n in items" :key="n.id" class="group flex items-start gap-3 py-3">
        <span class="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
          <UIcon :name="icons[n.type] ?? 'i-lucide-bell'" class="size-4" />
        </span>
        <div class="min-w-0 flex-1 space-y-2">
          <button class="block w-full text-left" @click="open(n)">
            <p class="text-sm text-highlighted">{{ n.message }}</p>
            <p class="text-xs text-muted">
              <NuxtTime v-if="n.createdAt" :datetime="n.createdAt" relative :title="formatDateTime(n.createdAt)" />
            </p>
          </button>

          <template v-if="n.prompt">
            <div v-if="promptStatus(n.prompt) === 'pending'" class="flex flex-wrap gap-1.5 pt-0.5">
              <UButton
                v-for="opt in n.prompt.options"
                :key="opt.id"
                size="xs"
                class="min-h-11 sm:min-h-0"
                :color="optionColor(opt.style)"
                :variant="optionVariant(opt.style)"
                :label="opt.label"
                :loading="submittingPrompt[n.prompt.id] === opt.id"
                :disabled="Boolean(submittingPrompt[n.prompt.id])"
                @click="chooseOption(n.prompt, opt)"
              />
            </div>
            <p
              v-else-if="promptStatus(n.prompt) === 'answered'"
              class="inline-flex items-center gap-1.5 text-xs text-muted"
            >
              <UIcon name="i-lucide-check" class="size-3.5 text-success" />
              <span>Selected: {{ n.prompt.selectedLabel || n.prompt.selectedOptionId }}</span>
            </p>
            <p v-else class="inline-flex items-center gap-1.5 text-xs text-dimmed">
              <UIcon name="i-lucide-clock" class="size-3.5" />
              <span>Expired</span>
            </p>
          </template>
        </div>
        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          icon="i-lucide-x"
          aria-label="Dismiss"
          @click="markRead(n.id)"
        />
      </li>
    </ul>
  </div>
</template>
