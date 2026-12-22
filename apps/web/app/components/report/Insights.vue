<script setup lang="ts">
/** What people keep asking about, with the tickets that say so. Costs AI credits, so only when someone asks. */
const props = defineProps<{ days: number; timeZone: string }>()
const insights = ref<{ headline: string; tickets: { id: number; title: string }[] }[] | null>(null)
const read = ref(0)
const busy = ref(false)
const problem = ref('')
let asked = 0
watch(
  () => props.days,
  () => {
    asked++
    insights.value = null
    busy.value = false
    problem.value = ''
  },
)
async function look() {
  const mine = ++asked
  busy.value = true
  problem.value = ''
  try {
    const result = await $fetch('/api/reports/insights', {
      method: 'POST',
      body: { days: props.days, timeZone: props.timeZone },
    })
    if (mine === asked) {
      insights.value = result.insights
      read.value = result.read
    }
  } catch (error) {
    if (mine === asked) problem.value = errorMessage(error)
  } finally {
    if (mine === asked) busy.value = false
  }
}
</script>

<template>
  <section class="panel" aria-labelledby="insights-heading" :aria-busy="busy">
    <header
      class="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
      :class="(insights || busy || problem) && 'border-b border-default'"
    >
      <div>
        <h2 id="insights-heading" class="title-group">What stands out</h2>
        <p v-if="!busy" class="mt-0.5 text-sm text-muted">
          {{
            insights?.length
              ? `Grouped by AI from the titles of ${read} tickets.`
              : 'AI reads the ticket titles and finds what people keep asking about.'
          }}
        </p>
      </div>
      <div class="flex gap-2">
        <UButton
          v-if="insights"
          to="/reports/ask"
          label="Ask a question"
          color="neutral"
          variant="ghost"
          size="sm"
          class="max-sm:min-h-11"
        />
        <UButton
          :label="insights ? 'Look again' : 'Find topics'"
          icon="i-lucide-sparkles"
          color="neutral"
          variant="outline"
          size="sm"
          :loading="busy"
          class="max-sm:min-h-11"
          @click="look"
        />
      </div>
    </header>
    <div v-if="busy" class="grid gap-5 px-4 py-4 sm:grid-cols-3" role="status" aria-label="Reading the titles">
      <div v-for="i in 3" :key="i" class="space-y-2">
        <USkeleton class="h-4 w-3/4" /><USkeleton class="h-3 w-full" /><USkeleton class="h-3 w-2/3" />
      </div>
    </div>
    <p v-else-if="problem" class="px-4 py-4 text-sm text-error" role="alert">{{ problem }}</p>
    <p v-else-if="insights && !insights.length" class="px-4 py-4 text-sm text-muted">
      Nothing keeps coming back in these days.
    </p>
    <ul v-else-if="insights" class="divide-y divide-default">
      <li v-for="(i, n) in insights" :key="n">
        <details class="group">
          <summary
            class="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
          >
            <span class="font-medium text-highlighted">{{ i.headline }}</span>
            <span class="flex shrink-0 items-center gap-2 text-muted tabular-nums">
              {{ i.tickets.length }} tickets
              <UIcon
                name="i-lucide-chevron-down"
                class="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              />
            </span>
          </summary>
          <ul class="pb-2">
            <li v-for="t in i.tickets" :key="t.id">
              <NuxtLink
                :to="`/tickets/${t.id}`"
                class="block truncate px-4 py-1.5 text-sm text-toned hover:bg-elevated/50 hover:text-highlighted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-sm:py-3"
                >{{ t.title }}</NuxtLink
              >
            </li>
          </ul>
        </details>
      </li>
    </ul>
  </section>
</template>
