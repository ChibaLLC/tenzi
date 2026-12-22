<script setup lang="ts">
const props = defineProps<{ answer: ReportAnswer }>()
const most = computed(() => Math.max(1, ...props.answer.rows.map((r) => r.value ?? 0)))
const all = ref(false)
const SHORT = 10
// A day has 24 hours: half of them would only confuse.
const long = computed(() => props.answer.by !== 'hour' && props.answer.rows.length > SHORT)
const rows = computed(() => (long.value && !all.value ? props.answer.rows.slice(0, SHORT) : props.answer.rows))
</script>

<template>
  <ReportFrame :answer="answer">
    <ul class="space-y-2 px-4 py-3">
      <li v-for="r in rows" :key="r.name" class="grid grid-cols-[minmax(5rem,9rem)_1fr_auto] items-center gap-3">
        <span class="truncate text-default" :title="reportRowName(r.name, answer.by)">{{
          reportRowName(r.name, answer.by)
        }}</span>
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
  </ReportFrame>
</template>
