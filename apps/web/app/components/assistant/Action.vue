<script setup lang="ts">
/**
 * A change the assistant prepared, exactly as it would be sent. The button here is what sends it, through the same
 * endpoints as the rest of Tenzi: the assistant can't (shared/types/assistant.ts).
 */
const action = defineModel<AssistantAction>({ required: true })
const sent = defineModel<string>('sent')
const busy = ref(false)
const problem = ref('')

const HEAD = computed(() => {
  const a = action.value
  if (a.kind === 'reply')
    return { icon: 'i-lucide-send', title: `Reply to ${a.to}`, button: 'Send reply', done: 'Reply sent' }
  if (a.kind === 'note')
    return { icon: 'i-lucide-lock', title: 'Internal note', button: 'Add note', done: 'Note added' }
  if (a.kind === 'change')
    return {
      icon: 'i-lucide-pencil',
      title: a.on === 'ticket' ? 'Change the ticket' : 'Change the chat',
      button: 'Make the change',
      done: 'Changed',
    }
  if (a.kind === 'task')
    return { icon: 'i-lucide-circle-check-big', title: 'New task', button: 'Create task', done: 'Task created' }
  return { icon: 'i-lucide-book-open', title: 'New article', button: 'Save draft', done: 'Draft saved' }
})
const about = computed(() => {
  const a = action.value
  return 'id' in a ? { title: a.title, to: a.on === 'ticket' ? `/tickets/${a.id}` : `/conversations?c=${a.id}` } : null
})
const word = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}`
const empty = computed(() => {
  const a = action.value
  return a.kind === 'reply' || a.kind === 'note' ? !a.text.trim() : a.kind !== 'change' && !a.title.trim()
})

async function send() {
  const a = action.value
  busy.value = true
  problem.value = ''
  try {
    if (a.kind === 'reply' || a.kind === 'note') {
      const body = new FormData()
      body.set('body', a.text)
      if (a.kind === 'note') body.set('internal', 'true')
      const url = a.on === 'ticket' ? `/api/tickets/${a.id}/comments` : `/api/conversations/${a.id}/messages`
      await $fetch<unknown>(url, { method: 'POST', body })
      sent.value = about.value!.to
    } else if (a.kind === 'change') {
      const chat = a.on === 'chat'
      await $fetch<unknown>(chat ? `/api/conversations/${a.id}` : `/api/tickets/${a.id}`, {
        method: 'PATCH',
        body: {
          ...(a.status ? { status: a.status.to } : {}),
          ...(a.assignee ? { assigneeId: a.assignee.id } : {}),
        },
      })
      sent.value = about.value!.to
    } else if (a.kind === 'task') {
      const task = await $fetch<{ number: number }>(`/api/projects/${a.project}/tasks`, {
        method: 'POST',
        body: { title: a.title, description: a.text, ticketId: a.ticketId },
      })
      sent.value = `/projects/${a.project}/${task.number}`
    } else {
      const article = await $fetch<{ id: number }>('/api/articles', {
        method: 'POST',
        body: { title: a.title, body: a.text },
      })
      sent.value = `/articles/${article.id}`
    }
  } catch (error) {
    problem.value = errorMessage(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="panel overflow-hidden" :aria-label="HEAD.title" @submit.prevent="send">
    <div class="flex flex-wrap items-center gap-x-2 border-b border-default px-4 py-2.5 text-sm">
      <UIcon :name="HEAD.icon" class="size-4 shrink-0 text-muted" />
      <span class="font-medium text-highlighted">{{ HEAD.title }}</span>
      <NuxtLink v-if="about" :to="about.to" class="min-w-0 truncate text-muted hover:text-default hover:underline">{{
        about.title
      }}</NuxtLink>
    </div>

    <dl v-if="action.kind === 'change'" class="grid gap-2 px-4 py-3 text-sm">
      <div v-if="action.status" class="flex gap-3">
        <dt class="w-24 shrink-0 text-muted">Status</dt>
        <dd class="text-highlighted">
          <span class="text-muted">{{ word(action.status.from) }} to</span> {{ word(action.status.to) }}
        </dd>
      </div>
      <div v-if="action.assignee" class="flex gap-3">
        <dt class="w-24 shrink-0 text-muted">Assigned to</dt>
        <dd class="text-highlighted">
          <span class="text-muted">{{ action.assignee.from ?? 'Nobody' }} to</span> {{ action.assignee.to ?? 'Nobody' }}
        </dd>
      </div>
    </dl>
    <div v-else class="grid gap-3 p-4">
      <USelect
        v-if="action.kind === 'task' && action.projects.length > 1"
        v-model="action.project"
        :items="action.projects.map((p) => ({ label: p.name, value: p.key }))"
        aria-label="Project"
        :disabled="!!sent"
        class="w-full sm:w-56 max-sm:min-h-11"
      />
      <UInput
        v-if="action.kind === 'task' || action.kind === 'article'"
        v-model="action.title"
        aria-label="Title"
        :disabled="!!sent"
        :ui="{ base: 'max-sm:min-h-11' }"
      />
      <UTextarea
        v-model="action.text"
        autoresize
        :rows="3"
        :maxrows="16"
        :disabled="!!sent"
        :aria-label="action.kind === 'reply' ? 'Reply' : action.kind === 'note' ? 'Note' : 'Text'"
      />
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3 border-t border-default px-4 py-3 text-sm">
      <p v-if="problem" class="text-error" role="alert">{{ problem }}</p>
      <p v-else-if="sent" class="flex items-center gap-1.5 text-default" role="status">
        <UIcon name="i-lucide-check" class="size-4 text-success" />{{ HEAD.done }}
      </p>
      <p v-else class="text-muted">
        <template v-if="action.kind === 'reply'">{{ action.to }} will see this.</template>
        <template v-else-if="action.kind === 'change'">People who follow it hear about it.</template>
        <template v-else>Only the team will see this.</template>
      </p>
      <UButton
        v-if="sent"
        :to="sent"
        label="Open"
        color="neutral"
        variant="outline"
        size="sm"
        class="max-sm:min-h-11"
      />
      <UButton
        v-else
        type="submit"
        :label="HEAD.button"
        size="sm"
        :loading="busy"
        :disabled="empty"
        class="max-sm:min-h-11"
      />
    </div>
  </form>
</template>
