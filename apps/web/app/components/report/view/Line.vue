<script setup lang="ts">
/** Change over time. Point at, tap or use the arrow keys to read one moment above the line. */
const props = defineProps<{ answer: ReportAnswer }>()
const picked = ref<number | null>(null)
const rows = computed(() => props.answer.rows)
watch(rows, () => (picked.value = null))
const top = computed(() => Math.max(1, ...rows.value.map((r) => r.value ?? 0)))
const x = (i: number) => (rows.value.length < 2 ? 50 : (i / (rows.value.length - 1)) * 100)
const y = (value: number) => 100 - (value / top.value) * 100
/** A time without tickets has no median: the line stops there instead of falling to zero. */
const path = computed(() => {
  let drawing = false
  return rows.value
    .map((r, i) => {
      if (r.value === null) return ((drawing = false), '')
      const step = `${drawing ? 'L' : 'M'}${x(i)} ${y(r.value)}`
      drawing = true
      return step
    })
    .join('')
})
/** Alone between two gaps, so there is no line to see it by. */
const lonely = computed(() =>
  rows.value.flatMap((r, i) =>
    r.value !== null && (rows.value[i - 1]?.value ?? null) === null && (rows.value[i + 1]?.value ?? null) === null
      ? [i]
      : [],
  ),
)
const dots = computed(() => (picked.value === null ? lonely.value : [...new Set([...lonely.value, picked.value])]))
const shown = computed(() => (picked.value === null ? null : (rows.value[picked.value] ?? null)))
const name = (i: number) => reportRowName(rows.value[i]!.name, props.answer.by)

function pick(event: PointerEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const at = ((event.clientX - box.left) / box.width) * (rows.value.length - 1)
  picked.value = Math.min(rows.value.length - 1, Math.max(0, Math.round(at)))
}
function step(by: number) {
  const from = picked.value ?? (by > 0 ? -1 : rows.value.length)
  picked.value = Math.min(rows.value.length - 1, Math.max(0, from + by))
}
</script>

<template>
  <ReportFrame :answer="answer">
    <div class="px-4 pt-3 pb-3">
      <p class="flex items-baseline gap-2" aria-live="polite">
        <span class="font-medium text-highlighted tabular-nums">{{
          reportValue(shown ? shown.value : answer.total, answer.unit)
        }}</span>
        <span class="text-xs text-muted">{{ shown ? name(picked!) : 'in all' }}</span>
      </p>
      <div
        class="relative mt-3 h-36 touch-pan-y rounded-sm border-b border-accented outline-none focus-visible:ring-2 focus-visible:ring-primary"
        role="group"
        tabindex="0"
        :aria-label="`${answer.title}. Use the arrow keys to read it`"
        @pointermove="pick"
        @pointerdown="pick"
        @pointerleave="picked = null"
        @blur="picked = null"
        @keydown.left.prevent="step(-1)"
        @keydown.right.prevent="step(1)"
      >
        <svg
          class="absolute inset-0 size-full overflow-visible"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            :d="path"
            fill="none"
            stroke="var(--ui-primary)"
            stroke-width="2"
            stroke-linejoin="round"
            stroke-linecap="round"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <span v-if="picked !== null" class="absolute inset-y-0 w-px bg-accented" :style="{ left: `${x(picked)}%` }" />
        <template v-for="i in dots" :key="i">
          <span
            v-if="rows[i]?.value != null"
            class="absolute size-2.5 -translate-1/2 rounded-full bg-primary ring-2 ring-(--tenzi-panel)"
            :style="{ left: `${x(i)}%`, top: `${y(rows[i]!.value!)}%` }"
          />
        </template>
      </div>
      <p v-if="rows.length > 1" class="mt-1.5 flex justify-between text-xs text-dimmed" aria-hidden="true">
        <span>{{ name(0) }}</span><span>{{ name(rows.length - 1) }}</span>
      </p>
    </div>
  </ReportFrame>
</template>
