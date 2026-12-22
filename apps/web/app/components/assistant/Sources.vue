<script setup lang="ts">
/** What an answer rests on, to check it. */
const props = defineProps<{ sources: AssistantItem[] }>()
const once = computed(() => props.sources.filter((s, i) => props.sources.findIndex((o) => o.to === s.to) === i))
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted">
    <span>From</span>
    <NuxtLink
      v-for="s in once"
      :key="s.to"
      :to="s.to"
      class="max-w-full truncate rounded-md border border-default px-2 py-1 text-default hover:bg-elevated/50 focus-visible:outline-2 focus-visible:outline-primary max-sm:py-2.5"
      :title="s.detail"
      >{{ s.title }}</NuxtLink
    >
  </div>
</template>
