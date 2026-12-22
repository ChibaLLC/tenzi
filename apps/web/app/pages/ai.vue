<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'

/**
 * The assistant: ask, and it looks things up or prepares a change (server/utils/assistant.ts). The conversation lives in
 * this tab only; nothing is stored. With only Report insights on, it answers questions about numbers.
 */
definePageMeta({ middleware: ['auth', 'internal'] })
useSeoMeta({ title: 'AI' })

const { admin, staff, user } = useAccess()
const { data: ai } = await useAiStatus()
const { turns, waiting, ask, stop, again, clear } = useAssistant()
const question = ref('')
const list = useTemplateRef('list')
const name = computed(() => user.value?.name.split(' ')[0] ?? '')
const SUGGESTIONS = computed(() =>
  ai.value.assistant
    ? [
        'Show me the open tickets nobody has taken',
        'What do people ask about most this month?',
        'What’s on my list?',
        staff.value ? 'Write an article from our latest resolved ticket' : 'Which open tickets have waited longest?',
      ]
    : [
        'What do people ask about most this month?',
        'How fast did we reply last week, compared with the week before?',
        'Which open tickets have waited longest?',
        'Give me an overview of this month',
      ],
)

async function send(text = question.value) {
  if (!text.trim() || waiting.value) return
  question.value = ''
  await follow(ask(text.trim()))
}
const retry = (turn: AssistantTurn) => follow(again(turn))

/** The newest question at the top, or as high as it goes, so its answer reads from the beginning. */
let following = 0
const showLast = () => list.value?.lastElementChild?.scrollIntoView({ block: 'start' })
useResizeObserver(list, () => {
  if (following) showLast()
})
/** Keeps it in view while the answer comes in, and for the moment it takes to be laid out. */
async function follow(answered: Promise<void>) {
  following++
  await nextTick()
  showLast()
  await answered
  setTimeout(() => following--, 500)
}
const reports = (t: AssistantTurn) => t.blocks.filter((b): b is ReportBlock => b.view !== 'found')
const lists = (t: AssistantTurn) => t.blocks.filter((b): b is AssistantFound => b.view === 'found')
</script>

<template>
  <UDashboardPanel id="assistant" :ui="{ body: 'p-0 sm:p-0 gap-0' }">
    <template #header>
      <AppNavbar title="AI">
        <template #right>
          <UButton
            v-if="turns.length"
            icon="i-lucide-square-pen"
            label="New chat"
            color="neutral"
            variant="outline"
            :ui="{ label: 'hidden md:inline' }"
            aria-label="New chat"
            class="max-sm:size-11 max-sm:justify-center"
            @click="clear()"
          />
        </template>
      </AppNavbar>
    </template>

    <template #body>
      <div v-if="!ai.assistant && !ai.insights" class="mx-auto w-full max-w-3xl px-4 py-6">
        <UEmpty
          icon="i-lucide-sparkles"
          title="Ask Tenzi anything"
          :description="
            admin
              ? 'Turn on the Assistant to find tickets, get answers and have replies written for you to check.'
              : 'An admin can turn on the Assistant in Settings > AI.'
          "
          :actions="admin ? [{ label: 'Open AI settings', to: '/settings/ai' }] : []"
        />
      </div>
      <div v-else class="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 sm:px-6">
        <div v-if="!turns.length" class="my-auto py-8">
          <h1 class="title-page">{{ ai.assistant ? `What do you need, ${name}?` : 'What would you like to know?' }}</h1>
          <p class="mt-2 text-[15px] text-pretty text-muted">
            <template v-if="ai.assistant && staff"
              >It looks things up and prepares the work. Nothing is sent or changed until you say so.</template
            >
            <template v-else-if="ai.assistant">It looks things up in tickets, chats, tasks and articles.</template>
            <template v-else>AI works out what you mean, and Tenzi does the counting.</template>
          </p>
          <ul class="mt-6 grid gap-2 sm:grid-cols-2">
            <li v-for="s in SUGGESTIONS" :key="s">
              <button
                type="button"
                class="panel h-full min-h-11 w-full px-4 py-3 text-left text-sm text-default hover:border-accented focus-visible:outline-2 focus-visible:outline-primary"
                @click="send(s)"
              >
                {{ s }}
              </button>
            </li>
          </ul>
        </div>
        <ol v-else ref="list" class="flex-1 space-y-8 py-6" aria-label="Conversation">
          <li v-for="(t, i) in turns" :key="i" class="scroll-mt-6 space-y-3">
            <p
              class="ml-auto w-fit max-w-[85%] rounded-xl bg-elevated px-4 py-2.5 text-[15px] break-words whitespace-pre-wrap text-highlighted"
            >
              {{ t.question }}
            </p>
            <div aria-live="polite">
              <p v-if="t.waiting" class="flex items-center gap-2 text-sm text-muted" role="status">
                <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />{{ t.step }}…
              </p>
              <div v-else-if="t.problem" class="flex flex-wrap items-center gap-3 text-sm" role="alert">
                <p class="text-error">{{ t.problem }}</p>
                <UButton
                  label="Try again"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="max-sm:min-h-11"
                  @click="retry(t)"
                />
              </div>
              <div v-else class="space-y-4">
                <MDC
                  :value="t.text"
                  :parser-options="userMarkdown"
                  class="text-[15px] text-default [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                />
                <ReportBlocks v-if="reports(t).length" :blocks="reports(t)" />
                <AssistantList v-for="(l, n) in lists(t)" :key="n" :found="l" />
                <AssistantAction v-if="t.action" v-model="t.action" v-model:sent="t.sent" />
                <AssistantSources v-if="t.sources.length" :sources="t.sources" />
              </div>
            </div>
          </li>
        </ol>
        <form class="sticky bottom-0 bg-default pt-2 pb-4" @submit.prevent="send()">
          <div class="flex items-end gap-2">
            <UTextarea
              v-model="question"
              :rows="1"
              autoresize
              :maxrows="5"
              :maxlength="2000"
              :placeholder="ai.assistant ? 'Ask, or say what needs doing…' : 'Ask about your tickets and chats…'"
              aria-label="Your question"
              class="flex-1"
              size="lg"
              :ui="{ base: 'max-sm:min-h-11' }"
              @keydown.enter.exact="
                (e: KeyboardEvent) => {
                  if (!e.isComposing) {
                    e.preventDefault()
                    send()
                  }
                }
              "
            />
            <UButton
              v-if="waiting"
              icon="i-lucide-square"
              size="lg"
              color="neutral"
              variant="outline"
              aria-label="Stop"
              class="max-sm:size-11 max-sm:justify-center"
              @click="stop()"
            />
            <UButton
              v-else
              type="submit"
              icon="i-lucide-arrow-up"
              size="lg"
              aria-label="Ask"
              :disabled="!question.trim()"
              class="max-sm:size-11 max-sm:justify-center"
            />
          </div>
          <p class="mt-2 text-xs text-muted">
            AI can get things wrong, so check its answers. The numbers are Tenzi’s own. This chat isn’t saved.
          </p>
        </form>
      </div>
    </template>
  </UDashboardPanel>
</template>
