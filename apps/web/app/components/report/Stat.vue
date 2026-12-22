<script setup lang="ts">
/** One number, and what it was before. It never says whether that's good: the team knows. */
const props = defineProps<{
  label: string
  value: number | null
  before?: number | null
  unit: ReportAnswer['unit']
  note?: string
}>()
const beforeText = computed(() =>
  props.before === null ? 'Nothing to compare with' : `${reportValue(props.before ?? null, props.unit)} before`,
)
</script>

<template>
  <div class="min-w-0 bg-panel px-4 py-3.5">
    <dt class="text-sm text-muted">{{ label }}</dt>
    <dd class="mt-1 text-[1.75rem] leading-[1.1] font-extrabold tracking-[-0.035em] text-highlighted">
      {{ reportValue(value, unit) }}
    </dd>
    <dd class="mt-1.5 text-xs text-muted tabular-nums">{{ note ?? beforeText }}</dd>
  </div>
</template>
