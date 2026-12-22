<script setup lang="ts">
/** Reports has two halves: the numbers, and asking about them. */
const route = useRoute()
const items = computed(() => [
  {
    label: 'Overview',
    icon: 'i-lucide-chart-column',
    to: { path: '/reports', query: route.query.days ? { days: route.query.days } : {} },
    active: route.path === '/reports',
  },
  { label: 'Ask', icon: 'i-lucide-message-circle-question', to: '/reports/ask', active: route.path === '/reports/ask' },
])
</script>

<template>
  <UDashboardToolbar>
    <UNavigationMenu :items="items" highlight aria-label="Reports" class="-mx-1 flex-1" />
  </UDashboardToolbar>
</template>
