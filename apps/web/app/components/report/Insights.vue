<script setup lang="ts">
/** What stands out, in words. Costs AI credits, so only when someone asks. */
const props = defineProps<{ days: number; timeZone: string }>()
const insights = ref<{ headline: string; detail: string }[] | null>(null)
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
    if (mine === asked) insights.value = result.insights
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
        <p v-if="!insights && !busy" class="mt-0.5 text-sm text-muted">
          AI reads these numbers and the ticket titles, and sums them up.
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
          :label="insights ? 'Look again' : 'Sum it up'"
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
    <div v-if="busy" class="grid gap-5 px-4 py-4 sm:grid-cols-3" role="status" aria-label="Reading the numbers">
      <div v-for="i in 3" :key="i" class="space-y-2">
        <USkeleton class="h-4 w-3/4" /><USkeleton class="h-3 w-full" /><USkeleton class="h-3 w-2/3" />
      </div>
    </div>
    <p v-else-if="problem" class="px-4 py-4 text-sm text-error" role="alert">{{ problem }}</p>
    <p v-else-if="insights && !insights.length" class="px-4 py-4 text-sm text-muted">
      Nothing happened in these days, so there’s nothing to sum up.
    </p>
    <ul v-else-if="insights" class="divide-y divide-default">
      <li v-for="(i, n) in insights" :key="n" class="px-4 py-3">
        <p class="text-sm font-medium text-highlighted">{{ i.headline }}</p>
        <p class="mt-0.5 text-sm text-pretty text-toned">{{ i.detail }}</p>
      </li>
    </ul>
  </section>
</template>
