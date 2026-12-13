<script setup lang="ts">
/**
 * AI on a ticket, for the team (rfcs/0002-ai.md): triage suggestions to accept or dismiss, and a summary on request.
 * Accepting applies the change as the person, like picking it by hand.
 */
const props = defineProps<{ ticket: TicketDetailDTO; labels: LabelDTO[]; canEdit: boolean; draftingNote: boolean }>()
const emit = defineEmits<{ updated: [ticket: TicketDTO]; draft: [] }>()
const toast = useToast()

const { data: status } = useFetch<AiStatusDTO>('/api/ai/status', {
  lazy: true,
  key: 'ai-status',
  getCachedData: keepAcrossPages,
  default: () => ({ summaries: false, writing: false, triage: false }),
})
const {
  data: suggestions,
  error: suggestionError,
  refresh: retrySuggestions,
} = useFetch<AiSuggestionDTO[]>(() => `/api/ai/tickets/${props.ticket.id}/suggestions`, {
  lazy: true,
  default: () => [],
})
type Summary = { body: string; createdAt: string; stale?: boolean }
const {
  data: summary,
  execute: loadSummary,
  status: summaryStatus,
} = useFetch<Summary | null>(() => `/api/ai/tickets/${props.ticket.id}/summary`, {
  lazy: true,
  default: () => null,
  immediate: false,
})
// The cached summary, once we know summaries are on.
watch(
  () => status.value.summaries,
  (on) => on && loadSummary(),
  { immediate: true },
)
onRealtime('ai.suggestions', (s) => s.ticketId === props.ticket.id && (suggestions.value = s.suggestions))

const pending = computed(() => (status.value.triage ? suggestions.value.filter((s) => s.state === 'pending') : []))
const applied = computed(() =>
  status.value.triage ? suggestions.value.filter((s) => s.state === 'applied' && s.field !== 'spam') : [],
)
const spam = computed(() => pending.value.find((s) => s.field === 'spam'))
const proposals = computed(() => pending.value.filter((s) => s.field !== 'spam'))
const labelName = (id: number) => props.labels.find((l) => l.id === id)?.name ?? 'a removed label'
const percent = (c: number | null) => (c === null ? '' : ` · ${Math.round(c * 100)}%`)
function describe(s: AiSuggestionDTO) {
  if (s.field === 'labels') return `Label: ${(s.value as number[]).map(labelName).join(', ')}`
  if (s.field === 'urgency') return `Urgency: ${urgencyMeta[s.value as TicketUrgency]?.label ?? s.value}`
  return 'Possible spam'
}

const busy = ref<number | null>(null)
async function decide(s: AiSuggestionDTO, state: 'accepted' | 'dismissed') {
  busy.value = s.id
  try {
    if (state === 'accepted') {
      const body =
        s.field === 'labels'
          ? { labelIds: [...new Set([...props.ticket.labelIds, ...(s.value as number[])])] }
          : s.field === 'urgency'
            ? { urgency: s.value }
            : null
      if (body) emit('updated', await $fetch<TicketDTO>(`/api/tickets/${props.ticket.id}`, { method: 'PATCH', body }))
    }
    suggestions.value = await $fetch<AiSuggestionDTO[]>(`/api/ai/suggestions/${s.id}`, {
      method: 'POST',
      body: { state },
    })
  } catch (e) {
    toast.add({ title: errorMessage(e), color: 'error' })
  } finally {
    busy.value = null
  }
}

const expanded = ref(false)
const summarising = ref(false)
const summaryError = ref('')
const revision = computed(() => [
  props.ticket.title,
  props.ticket.info,
  props.ticket.status,
  props.ticket.urgency,
  ...props.ticket.comments.flatMap((c) => [c.id, c.editedAt, c.body]),
])
const changed = ref(false)
watch(revision, () => {
  changed.value = true
})
async function summarise(refresh = false) {
  if (summarising.value) return
  expanded.value = true
  summaryError.value = ''
  summarising.value = true
  const before = revision.value
  try {
    summary.value = await $fetch<Summary>(`/api/ai/tickets/${props.ticket.id}/summary`, {
      method: 'POST',
      body: { refresh },
    })
    changed.value = before !== revision.value
  } catch (e) {
    summaryError.value = errorMessage(e, 'Couldn’t generate a summary. Try again.')
  } finally {
    summarising.value = false
  }
}
const visible = computed(
  () =>
    status.value.summaries ||
    (props.canEdit && status.value.writing) ||
    pending.value.length ||
    applied.value.length ||
    (status.value.triage && suggestionError.value),
)
</script>

<template>
  <section v-if="visible" aria-label="AI tools" class="space-y-2 text-sm">
    <div v-if="status.summaries || (canEdit && status.writing)" class="flex flex-wrap items-center gap-2">
      <UButton
        v-if="status.summaries"
        color="neutral"
        variant="outline"
        size="sm"
        class="max-sm:min-h-11"
        icon="i-lucide-sparkles"
        :loading="summarising || summaryStatus === 'pending'"
        :label="expanded ? 'Hide summary' : summary ? 'Show summary' : 'Summarise'"
        :aria-expanded="expanded"
        @click="expanded || summary ? (expanded = !expanded) : summarise()"
      />
      <UButton
        v-if="canEdit && status.writing"
        color="neutral"
        variant="outline"
        size="sm"
        class="max-sm:min-h-11"
        icon="i-lucide-pen-line"
        :label="draftingNote ? 'Draft a note' : 'Draft a reply'"
        @click="emit('draft')"
      />
      <span v-if="summary && status.summaries && (changed || summary.stale)" class="text-xs text-warning"
        >Summary out of date</span
      >
    </div>
    <div v-if="expanded && status.summaries" class="space-y-3 rounded-lg bg-muted p-4" aria-live="polite">
      <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
        <UIcon name="i-lucide-lock" /> Team only · May include internal notes
        <NuxtTime v-if="summary" :datetime="summary.createdAt" relative />
      </div>
      <p v-if="summarising" role="status">Summarising the ticket…</p>
      <p v-if="summaryError" role="alert" class="text-error">{{ summaryError }}</p>
      <MDC
        v-if="summary"
        :value="summary.body"
        :parser-options="userMarkdown"
        class="break-words text-default [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
      />
      <UButton
        v-if="!summarising"
        size="sm"
        color="neutral"
        variant="outline"
        class="max-sm:min-h-11"
        icon="i-lucide-refresh-cw"
        :label="summaryError ? 'Try again' : 'Update summary'"
        @click="summarise(true)"
      />
    </div>

    <UAlert
      v-if="spam"
      color="warning"
      variant="subtle"
      icon="i-lucide-shield-alert"
      :title="`Possible spam${percent(spam.confidence)}`"
    >
      <template v-if="canEdit" #actions>
        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          label="Not spam"
          :loading="busy === spam.id"
          @click="decide(spam, 'dismissed')"
        />
      </template>
    </UAlert>

    <p v-if="status.triage && suggestionError" class="text-sm text-muted">
      Couldn’t load AI suggestions.
      <UButton variant="link" size="sm" label="Try again" @click="retrySuggestions()" />
    </p>
    <ul v-if="proposals.length" class="space-y-2 rounded-lg border border-default p-3" aria-label="AI suggestions">
      <li class="text-xs font-medium text-muted">AI suggestions</li>
      <li v-for="s in proposals" :key="s.id" class="flex flex-wrap items-center gap-2">
        <span class="min-w-0 flex-1 text-default"
          >{{ describe(s) }}<span class="text-muted">{{ percent(s.confidence) }}</span>
          <span
            v-if="
              canEdit &&
              s.field === 'urgency' &&
              TICKET_URGENCIES.indexOf(s.value as TicketUrgency) > TICKET_URGENCIES.indexOf(ticket.urgency)
            "
            class="block text-xs text-muted"
            >Accepting may page the team.</span
          ></span
        >
        <template v-if="canEdit">
          <UButton
            size="xs"
            class="max-sm:min-h-11"
            label="Accept"
            :disabled="busy !== null"
            :loading="busy === s.id"
            @click="decide(s, 'accepted')"
          />
          <UButton
            size="xs"
            class="max-sm:min-h-11"
            color="neutral"
            variant="ghost"
            label="Dismiss"
            :disabled="busy !== null"
            @click="decide(s, 'dismissed')"
          />
        </template>
      </li>
    </ul>
    <p v-for="s in applied" :key="s.id" class="text-xs text-muted">
      {{ describe(s) }} was applied by AI{{ percent(s.confidence) }}.
    </p>
  </section>
</template>
