<script setup lang="ts">
const { user } = useAccess()
const page = ref(1)
const { data, status, refresh } = await useFetch<{ items: TicketDTO[]; total: number }>('/api/tickets', {
  key: `guest-tickets:${user.value?.id}`,
  query: { scope: 'mine', page, pageSize: 5 },
})
onRealtime('ticket.created', () => refresh())
onRealtime('ticket.updated', () => refresh())
onRealtime('ticket.deleted', () => refresh())
onRealtimeResync(() => refresh())
</script>

<template>
  <section v-if="status === 'error' || data?.total || page > 1" class="mb-6" aria-label="My tickets">
    <h2 class="mb-2 font-semibold text-highlighted">My tickets</h2>
    <UAlert
      v-if="status === 'error'"
      title="Couldn't load your tickets"
      color="error"
      :actions="[{ label: 'Try again', onClick: () => refresh() }]"
    />
    <template v-else>
      <NuxtLink
        v-for="ticket in data?.items"
        :key="ticket.id"
        :to="`/tickets/${ticket.id}`"
        class="flex min-h-11 items-center justify-between gap-3 rounded-md px-2 hover:bg-muted focus-visible:outline-primary"
      >
        <span class="truncate">{{ ticket.title }}</span>
        <span class="text-sm text-muted">{{ ticket.status }}</span>
      </NuxtLink>
      <UPagination
        v-if="page > 1 || (data?.total ?? 0) > 5"
        v-model:page="page"
        :total="data?.total ?? 0"
        :items-per-page="5"
      />
    </template>
  </section>
</template>
