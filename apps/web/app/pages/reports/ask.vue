<script setup lang="ts">
/** Ask about the numbers in your own words. The conversation lives in this tab only; nothing is stored. */
definePageMeta({ middleware: ['auth', 'internal'] })
useSeoMeta({ title: 'Ask your reports' })

interface Turn {
  question: string
  text: string
  blocks: ReportBlock[]
  problem?: string
  waiting?: boolean
}
const { admin } = useAccess()
const { data: ai } = await useFetch<AiStatusDTO>('/api/ai/status', {
  key: 'ai-status',
  default: () => ({ summaries: false, writing: false, triage: false, insights: false }),
})
const turns = useState<Turn[]>('report-chat', () => [])
const question = ref('')
const list = useTemplateRef('list')
const waiting = computed(() => turns.value.some((t) => t.waiting))
const SUGGESTIONS = [
  'What do people ask about most this month?',
  'How fast did we reply last week, compared with the week before?',
  'Which open tickets have waited longest?',
  'Give me an overview of this month',
]

// Left in the middle of an answer: it isn't coming any more.
onMounted(() => (turns.value = turns.value.filter((t) => !t.waiting)))

async function ask(text = question.value) {
  const asked = text.trim()
  if (!asked || waiting.value) return
  question.value = ''
  const history = turns.value
    .filter((t) => t.text)
    .slice(-6)
    .map((t) => ({ question: t.question, answer: [t.text, ...t.blocks.map((b) => b.answer.title)].join('\n') }))
  turns.value.push({ question: asked, text: '', blocks: [], waiting: true })
  const turn = turns.value.at(-1)!
  await showLast()
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    Object.assign(
      turn,
      await $fetch('/api/reports/ask', { method: 'POST', body: { question: asked, history, timeZone } }),
    )
  } catch (error) {
    turn.problem = errorMessage(error)
  }
  turn.waiting = false
  await showLast()
}
function again(turn: Turn) {
  turns.value = turns.value.filter((t) => t !== turn)
  ask(turn.question)
}
/** The newest question at the top, so its answer reads from the beginning. */
async function showLast() {
  await nextTick()
  list.value?.lastElementChild?.scrollIntoView({ block: 'start' })
}
</script>

<template>
  <UDashboardPanel id="reports-ask" :ui="{ body: 'p-0 sm:p-0 gap-0' }">
    <template #header>
      <AppNavbar title="Reports">
        <template #right>
          <UButton
            v-if="turns.length"
            icon="i-lucide-square-pen"
            label="New chat"
            color="neutral"
            variant="outline"
            :disabled="waiting"
            :ui="{ label: 'hidden md:inline' }"
            aria-label="New chat"
            class="max-sm:size-11 max-sm:justify-center"
            @click="turns = []"
          />
        </template>
      </AppNavbar>
      <ReportTabs />
    </template>

    <template #body>
      <div v-if="!ai.insights" class="mx-auto w-full max-w-3xl px-4 py-6">
        <UEmpty
          icon="i-lucide-message-circle-question"
          title="Ask questions about your tickets"
          :description="
            admin
              ? 'Turn on Report insights to ask things like “When are we busiest?” and get the numbers back.'
              : 'An admin can turn this on with Report insights in Settings > AI.'
          "
          :actions="admin ? [{ label: 'Open AI settings', to: '/settings/ai' }] : []"
        />
      </div>
      <div v-else class="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 sm:px-6">
        <div v-if="!turns.length" class="my-auto py-8">
          <h1 class="title-page">What would you like to know?</h1>
          <p class="mt-2 text-[15px] text-pretty text-muted">
            Ask about tickets and support chats. AI works out what you mean, and Tenzi does the counting.
          </p>
          <ul class="mt-6 grid gap-2 sm:grid-cols-2">
            <li v-for="s in SUGGESTIONS" :key="s">
              <button
                type="button"
                class="panel h-full min-h-11 w-full px-4 py-3 text-left text-sm text-default hover:border-accented focus-visible:outline-2 focus-visible:outline-primary"
                @click="ask(s)"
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
              <div v-if="t.waiting" class="space-y-2" role="status" aria-label="Counting">
                <p class="text-sm text-muted">Counting…</p>
                <USkeleton class="h-4 w-3/4" /><USkeleton class="h-4 w-1/2" />
              </div>
              <div v-else-if="t.problem" class="flex flex-wrap items-center gap-3 text-sm" role="alert">
                <p class="text-error">{{ t.problem }}</p>
                <UButton
                  label="Try again"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="max-sm:min-h-11"
                  @click="again(t)"
                />
              </div>
              <div v-else class="space-y-4">
                <MDC
                  :value="t.text"
                  :parser-options="userMarkdown"
                  class="text-[15px] text-default [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                />
                <ReportBlocks v-if="t.blocks.length" :blocks="t.blocks" />
              </div>
            </div>
          </li>
        </ol>
        <form class="sticky bottom-0 bg-default pt-2 pb-4" @submit.prevent="ask()">
          <div class="flex items-end gap-2">
            <UTextarea
              v-model="question"
              :rows="1"
              autoresize
              :maxrows="5"
              :maxlength="500"
              placeholder="Ask about your tickets and chats…"
              aria-label="Your question"
              class="flex-1"
              size="lg"
              :ui="{ base: 'max-sm:min-h-11' }"
              @keydown.enter.exact="
                (e: KeyboardEvent) => {
                  if (!e.isComposing) {
                    e.preventDefault()
                    ask()
                  }
                }
              "
            />
            <UButton
              type="submit"
              icon="i-lucide-arrow-up"
              size="lg"
              aria-label="Ask"
              :disabled="!question.trim()"
              :loading="waiting"
              class="max-sm:size-11 max-sm:justify-center"
            />
          </div>
          <p class="mt-2 text-xs text-muted">
            AI can misread a question, so check what was counted. The numbers are Tenzi’s own. This chat isn’t saved.
          </p>
        </form>
      </div>
    </template>
  </UDashboardPanel>
</template>
