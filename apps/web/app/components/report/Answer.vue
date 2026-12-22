<script setup lang="ts">
/** The numbers an answer rests on, so nobody has to take the AI's word for it. */
const props = defineProps<{ answer: ReportAnswer }>()
const most = computed(() => Math.max(1, ...props.answer.rows.map((r) => r.value ?? 0)))
const all = ref(false)
const SHORT = 10
// A day has 24 hours: half of them would only confuse.
const long = computed(() => props.answer.by !== 'hour' && props.answer.rows.length > SHORT)
const rows = computed(() => (long.value && !all.value ? props.answer.rows.slice(0, SHORT) : props.answer.rows))
const inTime = computed(() => ['day', 'week', 'month'].includes(props.answer.by ?? ''))
const day = (d: string) => formatCalendarDay(d, { day: 'numeric', month: 'short', year: 'numeric' })
const rowName = (name: string) => {
  if (!inTime.value) return name
  return props.answer.by === 'month'
    ? formatMonth(name.slice(0, 7))
    : formatCalendarDay(name, {
        weekday: props.answer.by === 'day' ? 'short' : undefined,
        day: 'numeric',
        month: 'short',
      })
}
const linkTo = (e: ReportAnswer['examples'][number]) =>
  e.about === 'chats' ? { path: '/conversations', query: { c: e.id } } : `/tickets/${e.id}`
</script>

<template>
  <figure class="panel text-sm">
    <figcaption class="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-default px-4 py-2.5">
      <span class="font-medium text-highlighted">{{ answer.title }}</span>
      <span class="text-xs text-muted">{{ day(answer.from) }} to {{ day(answer.to) }}</span>
    </figcaption>
    <p v-if="!answer.sample" class="px-4 py-4 text-muted">Nothing matches.</p>
    <template v-else>
      <div v-if="!answer.rows.length" class="flex items-baseline gap-2 px-4 py-3">
        <span class="text-[1.75rem] leading-[1.1] font-extrabold tracking-[-0.035em] text-highlighted">{{
          reportValue(answer.total, answer.unit)
        }}</span>
        <span v-if="answer.unit !== 'count'" class="text-xs text-muted">from {{ answer.sample }}</span>
      </div>
      <ul v-else class="space-y-2 px-4 py-3">
        <li v-for="r in rows" :key="r.name" class="grid grid-cols-[minmax(5rem,9rem)_1fr_auto] items-center gap-3">
          <span class="truncate text-default" :title="rowName(r.name)">{{ rowName(r.name) }}</span>
          <span class="h-1.5 rounded-full bg-elevated"
            ><span class="block h-full rounded-full bg-primary" :style="{ width: `${((r.value ?? 0) / most) * 100}%` }"
          /></span>
          <span class="min-w-12 text-right text-highlighted tabular-nums">{{ reportValue(r.value, answer.unit) }}</span>
        </li>
        <li v-if="long">
          <UButton
            :label="all ? 'Show fewer' : `Show all ${answer.rows.length}`"
            color="neutral"
            variant="link"
            size="sm"
            class="px-0"
            @click="all = !all"
          />
        </li>
      </ul>
      <details v-if="answer.examples.length" class="border-t border-default">
        <summary
          class="cursor-pointer px-4 py-2.5 text-muted hover:text-default focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-sm:py-3.5"
        >
          Look at some of them
        </summary>
        <ul class="divide-y divide-default border-t border-default">
          <li v-for="e in answer.examples" :key="e.id">
            <NuxtLink
              :to="linkTo(e)"
              class="flex items-baseline justify-between gap-3 px-4 py-2 hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-sm:py-3"
            >
              <span class="truncate text-default">{{ e.title }}</span>
              <span v-if="e.value !== null" class="shrink-0 text-xs text-muted tabular-nums">{{
                spokenMinutes(e.value)
              }}</span>
            </NuxtLink>
          </li>
        </ul>
      </details>
    </template>
  </figure>
</template>
