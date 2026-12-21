<script setup lang="ts">
/** The headline status at the top of the public pages: from open public issues and, if any, monitored services. */
const props = defineProps<{ status: PublicOverview['status']; services?: PublicServiceDTO[] }>()
const down = computed(() => (props.services ?? []).filter((s) => s.state === 'down').length)
const degraded = computed(() => (props.services ?? []).filter((s) => s.state === 'degraded').length)
const tone = computed(() => {
  if (down.value) return { icon: 'i-lucide-circle-x', iconClass: 'text-error', title: down.value === 1 ? 'A service is down' : `${down.value} services are down`, text: 'The team has been alerted.' }
  if (props.status.urgent) return { icon: 'i-lucide-triangle-alert', iconClass: 'text-warning', title: 'Urgent issue in progress', text: `${props.status.open} open issue${props.status.open === 1 ? '' : 's'}. Follow one to get updates.` }
  if (degraded.value) return { icon: 'i-lucide-gauge', iconClass: 'text-warning', title: 'Some services are slow', text: 'Everything works, more slowly than usual.' }
  if (props.status.open) return { icon: 'i-lucide-info', iconClass: 'text-info', title: `${props.status.open} known issue${props.status.open === 1 ? '' : 's'}`, text: 'The team is working on them. Follow one to get updates.' }
  return { icon: 'i-lucide-circle-check', iconClass: 'text-success', title: 'All systems operational', text: 'No known issues right now.' }
})
</script>

<template>
  <div class="flex items-center gap-3 rounded-[10px] border border-default bg-default p-4" role="status">
    <UIcon :name="tone.icon" class="size-5 shrink-0" :class="tone.iconClass" />
    <div class="min-w-0 flex-1">
      <p class="text-[17px] font-semibold tracking-[-0.01em] text-highlighted">{{ tone.title }}</p>
      <p class="text-sm text-muted">{{ tone.text }}</p>
    </div>
  </div>
</template>
