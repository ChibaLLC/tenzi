<script setup lang="ts">
/** When people write: a square for every hour of the week, stronger with more tickets and chats started. */
const props = defineProps<{ report: ReportDTO }>()
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const most = computed(() => Math.max(1, ...props.report.busy.flat()))
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`
const strength = (n: number) => (n ? 22 + (n / most.value) * 78 : 0)
const picked = ref<{ d: number; h: number } | null>(null)
const busiest = computed(() => {
  let best = { d: 0, h: 0, n: 0 }
  props.report.busy.forEach((row, d) => row.forEach((n, h) => n > best.n && (best = { d, h, n })))
  return best.n ? best : null
})
const line = computed(() => {
  const at = picked.value ?? busiest.value
  if (!at) return 'Nothing yet'
  const n = props.report.busy[at.d]![at.h]!
  return `${picked.value ? '' : 'Busiest: '}${DAYS[at.d]} ${hour(at.h)}, ${n} started`
})
</script>

<template>
  <section class="panel" aria-labelledby="busy-heading">
    <header class="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-default px-4 py-3">
      <h2 id="busy-heading" class="title-group">When people write</h2>
      <p class="text-sm text-muted">{{ line }}</p>
    </header>
    <div class="px-4 py-4" @mouseleave="picked = null">
      <div v-for="(row, d) in report.busy" :key="d" class="flex items-center gap-2" aria-hidden="true">
        <span class="w-7 shrink-0 text-xs text-muted">{{ DAYS[d]!.slice(0, 3) }}</span>
        <span class="flex min-w-0 flex-1">
          <span
            v-for="(n, h) in row"
            :key="h"
            class="min-w-0 flex-1 p-px"
            @mouseenter="picked = { d, h }"
            @click="picked = { d, h }"
          >
            <span
              class="block h-5 rounded-[3px] bg-elevated"
              :style="
                n
                  ? { background: `color-mix(in oklab, var(--ui-primary) ${strength(n)}%, var(--color-panel))` }
                  : undefined
              "
            />
          </span>
        </span>
      </div>
      <div class="mt-1 flex pl-9 text-xs text-dimmed" aria-hidden="true">
        <span v-for="h in [0, 6, 12, 18]" :key="h" class="flex-1">{{ hour(h) }}</span>
      </div>
      <table class="sr-only">
        <caption>
          Tickets and chats started, by day and hour
        </caption>
        <tbody>
          <tr v-for="(row, d) in report.busy" :key="d">
            <th scope="row">{{ DAYS[d] }}</th>
            <td>
              {{
                row
                  .map((n, h) => (n ? `${hour(h)}: ${n}` : ''))
                  .filter(Boolean)
                  .join(', ') || 'None'
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
