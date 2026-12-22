<script setup lang="ts">
/** What Tenzi found: every row is a link to the real thing. */
defineProps<{ found: AssistantFound }>()
</script>

<template>
  <ul v-if="found.items.length" class="panel divide-y divide-default">
    <li v-for="i in found.items" :key="i.to">
      <NuxtLink
        :to="i.to"
        class="flex flex-col px-4 py-2.5 hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
      >
        <span class="truncate text-sm text-highlighted">{{ i.title }}</span>
        <span class="shrink-0 text-xs text-muted">{{ i.detail }}</span>
      </NuxtLink>
    </li>
  </ul>
</template>
