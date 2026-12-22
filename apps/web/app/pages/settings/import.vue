<script setup lang="ts">
/** Settings → Import data: bring people and tickets in from elsewhere (rfcs/0010-importer.md). */
import { useEventListener, watchDebounced } from '@vueuse/core'
import type { ImportData } from '~/utils/import/read'

definePageMeta({ middleware: ['auth', 'admin'] })
useSeoMeta({ title: 'Import data' })

const { running, kind, done, added, error, skipped, run, stop } = useDataImport()
const KINDS: Record<ImportKind, string> = {
  people: 'People',
  tickets: 'Tickets',
  comments: 'Comments',
  files: 'Attachments',
}
const ONE: Record<ImportKind, string> = {
  people: 'person',
  tickets: 'ticket',
  comments: 'comment',
  files: 'attachment',
}
const counted = (kind: ImportKind, n: number) => `${number(n)} ${n === 1 ? ONE[kind] : KINDS[kind].toLowerCase()}`
const NAMES: Record<ImportFormat, string> = { csv: 'CSV', zendesk: 'Zendesk', tenzi: 'Tenzi' }
const number = (n: number) => n.toLocaleString()

// --- choosing files --------------------------------------------------------------------------------------------------
const chosen = ref<File[] | null>(null)
const data = shallowRef<ImportData | null>(null)
const reading = ref(false)
const problem = ref('')
const source = ref('')
const here = ref<ImportCounts | null>(null)
const started = ref(false)
const finished = ref(false)

watch(chosen, async (files) => {
  data.value = null
  started.value = false
  finished.value = false
  // Emptied after a file couldn't be read: that message stays until other files are chosen.
  if (!files?.length) return
  problem.value = ''
  reading.value = true
  try {
    const { readImport } = await import('~/utils/import/read')
    data.value = await readImport(files)
    source.value = NAMES[data.value.format]
  } catch (e) {
    problem.value = e instanceof Error ? e.message : 'This file can’t be read'
    chosen.value = null
  } finally {
    reading.value = false
  }
})

const total = computed(() => (data.value ? countsOf(data.value) : null))
const present = computed(() => IMPORT_KINDS.filter((k) => total.value?.[k]))
const validSource = computed(() => /^[^:]{1,40}$/.test(source.value.trim()))

/** What an earlier run brought in under the same name. */
async function check() {
  here.value = null
  const name = source.value.trim()
  if (!data.value || !validSource.value) return
  const counts = await $fetch<ImportCounts>('/api/settings/import', { query: { source: name } }).catch(() => null)
  if (name === source.value.trim()) here.value = counts
}
watchDebounced([data, source], check, { debounce: 300 })
const again = computed(() => IMPORT_KINDS.filter((k) => here.value?.[k]))

// --- running -----------------------------------------------------------------------------------------------------------
async function start() {
  if (!data.value) return
  started.value = true
  finished.value = await run(source.value.trim(), data.value)
  await check()
}
function reset() {
  problem.value = ''
  chosen.value = null
  data.value = null
  started.value = false
  finished.value = false
  error.value = ''
}
useEventListener('beforeunload', (e: BeforeUnloadEvent) => running.value && e.preventDefault())
onBeforeRouteLeave(() => !running.value || window.confirm('Stop the import? You can go on later with the same file.'))
onBeforeUnmount(stop)
const touch = 'max-sm:min-h-11'
</script>

<template>
  <div class="space-y-8">
    <div>
      <h1 class="text-lg font-semibold text-highlighted">Import data</h1>
      <p class="text-sm text-muted">
        Bring people, tickets, comments and attachments from another help desk. Nobody gets an email or a notification.
      </p>
    </div>

    <template v-if="!data">
      <UFileUpload
        v-model="chosen"
        multiple
        accept=".zip,.csv,.json,.ndjson,.jsonl"
        icon="i-lucide-upload"
        label="Choose files"
        description="CSV files, Zendesk’s JSON export or a Tenzi export"
        class="min-h-44 w-full"
        :disabled="reading"
        :preview="false"
      />
      <p v-if="reading" class="text-sm text-muted" role="status">Reading the files…</p>
      <UAlert v-if="problem" color="error" variant="subtle" icon="i-lucide-triangle-alert" :title="problem" />
      <p class="text-sm text-muted">
        The files are read in your browser. You see what’s in them before anything is imported.
        <NuxtLink
          to="https://chiballc.github.io/tenzi/admin/import-data"
          external
          target="_blank"
          class="text-highlighted underline"
        >
          How to prepare them
        </NuxtLink>
      </p>
    </template>

    <template v-else>
      <section class="space-y-3" aria-labelledby="found">
        <h2 id="found" class="text-sm font-semibold text-highlighted">From {{ NAMES[data.format] }}</h2>
        <dl class="divide-y divide-default rounded-[10px] border border-default">
          <div v-for="k in present" :key="k" class="flex items-center gap-3 px-4 py-3 text-sm" :data-import="k">
            <dt class="flex-1 text-highlighted">{{ KINDS[k] }}</dt>
            <dd class="text-muted tabular-nums">
              <template v-if="started">{{ number(done[k]) }} of {{ number(total![k]) }}</template>
              <template v-else>{{ number(total![k]) }}</template>
            </dd>
            <UIcon
              v-if="started && done[k] === total![k]"
              name="i-lucide-check"
              class="size-4 text-success"
              aria-label="Done"
            />
            <span v-else-if="started" class="size-4" />
          </div>
        </dl>
        <UProgress
          v-if="running"
          :model-value="done[kind]"
          :max="total![kind] || 1"
          size="sm"
          :aria-label="`Importing ${KINDS[kind].toLowerCase()}`"
        />
      </section>

      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="The import stopped"
        :description="`${error} Nothing is lost: it goes on where it stopped.`"
      />
      <section v-if="skipped.length" class="space-y-2" aria-labelledby="skipped">
        <h2 id="skipped" class="text-sm font-semibold text-highlighted">Attachments left out</h2>
        <ul
          class="max-h-48 list-disc space-y-1 overflow-y-auto ps-5 text-sm text-muted"
          tabindex="0"
          aria-labelledby="skipped"
        >
          <li v-for="(text, i) in skipped" :key="i" class="break-words">{{ text }}</li>
        </ul>
      </section>
      <p v-if="finished" class="text-sm text-highlighted" role="status">
        Imported {{ number(added.tickets) }} new {{ added.tickets === 1 ? 'ticket' : 'tickets' }} and
        {{ number(added.people) }} new {{ added.people === 1 ? 'person' : 'people' }}.
      </p>

      <template v-if="!started">
        <section v-if="data.tickets.length" class="space-y-3" aria-labelledby="first">
          <h2 id="first" class="text-sm font-semibold text-highlighted">First tickets</h2>
          <ul class="divide-y divide-default rounded-[10px] border border-default">
            <li v-for="t in data.tickets.slice(0, 3)" :key="t.key" class="flex items-center gap-3 px-4 py-3 text-sm">
              <span class="min-w-0 flex-1 truncate text-highlighted">{{ t.title }}</span>
              <span class="shrink-0 text-muted max-sm:hidden">{{ formatDateTime(t.createdAt) }}</span>
              <TicketStatusBadge :status="t.status" />
            </li>
          </ul>
        </section>

        <section v-if="data.problemCount" class="space-y-2" aria-labelledby="problems">
          <h2 id="problems" class="text-sm font-semibold text-highlighted">Left out or changed</h2>
          <ul
            class="max-h-48 list-disc space-y-1 overflow-y-auto ps-5 text-sm text-muted"
            tabindex="0"
            aria-labelledby="problems"
          >
            <li v-for="(text, i) in data.problems" :key="i" class="break-words">{{ text }}</li>
          </ul>
          <p v-if="data.problemCount > data.problems.length" class="text-sm text-muted">
            And {{ number(data.problemCount - data.problems.length) }} more.
          </p>
        </section>

        <UFormField
          label="Name of this import"
          description="Use the same name to go on with an earlier import."
          :error="!validSource && 'Use up to 40 characters, without a colon'"
        >
          <UInput v-model="source" class="w-full sm:w-64" :class="touch" />
        </UFormField>
        <p v-if="again.length" class="text-sm text-muted" role="status">
          Already here: {{ again.map((k) => counted(k, here![k])).join(', ') }}. They’re skipped.
        </p>
      </template>

      <div class="flex flex-wrap justify-end gap-2">
        <template v-if="running">
          <p class="flex-1 text-sm text-muted">Keep this page open.</p>
          <UButton label="Stop" color="neutral" variant="outline" :class="touch" @click="stop" />
        </template>
        <template v-else-if="finished">
          <UButton label="Import more" color="neutral" variant="outline" :class="touch" @click="reset" />
          <UButton label="Open tickets" to="/tickets" :class="touch" />
        </template>
        <template v-else>
          <UButton label="Choose other files" color="neutral" variant="ghost" :class="touch" @click="reset" />
          <UButton :label="started ? 'Go on' : 'Import'" :disabled="!validSource" :class="touch" @click="start" />
        </template>
      </div>
    </template>
  </div>
</template>
