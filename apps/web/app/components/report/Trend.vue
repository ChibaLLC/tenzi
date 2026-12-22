<script setup lang="ts">
/** Tickets opened and resolved, side by side. Point at, tap or tab to a day to read it above the chart. */
const props = defineProps<{ report: ReportDTO }>()
const picked = ref<number | null>(null)
const rows = computed(() => props.report.trend)
watch(rows, () => (picked.value = null))
/** A round number at the top, so the lines read well: 1, 2, 5, 10, 20… */
const top = computed(() => {
  const most = Math.max(1, ...rows.value.flatMap((r) => [r.opened, r.resolved]))
  const power = 10 ** Math.floor(Math.log10(most))
  return [1, 2, 4, 5, 10].map((n) => n * power).find((n) => n >= most)!
})
const height = (n: number) => `${(n / top.value) * 100}%`
const label = (day: string) => formatCalendarDay(day, { day: 'numeric', month: 'short' })
const name = (day: string) =>
  props.report.trendBy === 'week'
    ? `Week of ${label(day)}`
    : formatCalendarDay(day, { weekday: 'short', day: 'numeric', month: 'short' })
const shown = computed(() => (picked.value === null ? null : rows.value[picked.value]))
const sums = computed(
  () => shown.value ?? { opened: props.report.opened.now ?? 0, resolved: props.report.resolved.now ?? 0 },
)
/** About six dates under the chart, whatever the length. */
const every = computed(() => Math.max(1, Math.ceil(rows.value.length / 6)))
</script>

<template>
  <section class="panel" aria-labelledby="trend-heading">
    <header class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-default px-4 py-3">
      <h2 id="trend-heading" class="title-group">Opened and resolved</h2>
      <p class="flex flex-wrap items-center gap-x-4 text-sm text-toned tabular-nums" aria-live="polite">
        <span class="text-muted">{{ shown ? name(shown.day) : `All ${report.days} days` }}</span>
        <span class="inline-flex items-center gap-1.5"
          ><span class="size-2.5 rounded-[3px] bg-zinc-400 dark:bg-zinc-500" />{{ sums.opened }} opened</span
        >
        <span class="inline-flex items-center gap-1.5"
          ><span class="size-2.5 rounded-[3px] bg-primary" />{{ sums.resolved }} resolved</span
        >
      </p>
    </header>
    <div class="px-4 pt-5 pb-3" @mouseleave="picked = null">
      <div class="relative h-44">
        <div class="absolute inset-x-0 top-0 border-t border-default">
          <span class="absolute -top-2 right-0 w-7 bg-panel text-right text-xs text-dimmed tabular-nums">{{
            top
          }}</span>
        </div>
        <div class="absolute left-0 right-8 top-1/2 border-t border-dashed border-default" />
        <div class="absolute inset-y-0 left-0 right-8 flex border-b border-accented">
          <button
            v-for="(row, i) in rows"
            :key="row.day"
            type="button"
            class="relative flex h-full min-w-0 flex-1 items-end justify-center gap-px rounded-t-sm px-px outline-none focus-visible:ring-2 focus-visible:ring-primary sm:gap-0.5"
            :class="picked === i && 'bg-elevated'"
            :aria-label="`${name(row.day)}: ${row.opened} opened, ${row.resolved} resolved`"
            @mouseenter="picked = i"
            @focus="picked = i"
            @blur="picked = null"
            @click="picked = i"
          >
            <span
              class="w-full max-w-3 rounded-t-[3px] bg-zinc-400 dark:bg-zinc-500"
              :style="{ height: height(row.opened) }"
            />
            <span class="w-full max-w-3 rounded-t-[3px] bg-primary" :style="{ height: height(row.resolved) }" />
          </button>
        </div>
      </div>
      <div class="mt-1.5 mr-8 flex text-xs text-dimmed tabular-nums" aria-hidden="true">
        <span v-for="(row, i) in rows" :key="row.day" class="min-w-0 flex-1"
          ><span v-if="i % every === 0" class="whitespace-nowrap">{{ label(row.day) }}</span></span
        >
      </div>
    </div>
  </section>
</template>
