<script setup lang="ts">
/** A ticket's SLA timers, for the team: the most pressing one on a line, or `all` of them. */
const props = defineProps<{ timers: SlaTimerDTO[]; all?: boolean }>()
const now = useMinute()
const shown = computed(() => {
  const timers = props.timers.map((t) => slaNow(t, now.value))
  if (props.all) return timers
  const first = slaHeadline(timers)
  return first ? [first] : []
})
const LOOK: Record<SlaState, { icon: string; class: string }> = {
  running: { icon: 'i-lucide-timer', class: 'text-muted' },
  soon: { icon: 'i-lucide-timer', class: 'text-warning' },
  late: { icon: 'i-lucide-triangle-alert', class: 'text-error' },
  missed: { icon: 'i-lucide-triangle-alert', class: 'text-error' },
  paused: { icon: 'i-lucide-pause', class: 'text-muted' },
  met: { icon: 'i-lucide-check', class: 'text-muted' },
}
</script>

<template>
  <component :is="all ? 'ul' : 'span'" v-if="shown.length" :class="all ? 'space-y-1' : 'inline-flex'">
    <component
      :is="all ? 'li' : 'span'"
      v-for="t in shown"
      :key="t.timer"
      class="flex items-center gap-1 tabular-nums"
      :class="LOOK[t.state].class"
      :title="t.state === 'paused' ? undefined : `Target: ${formatDateTime(t.dueAt)}`"
    >
      <UIcon :name="LOOK[t.state].icon" class="size-3.5 shrink-0" />{{ slaText(t, now) }}
    </component>
  </component>
</template>
