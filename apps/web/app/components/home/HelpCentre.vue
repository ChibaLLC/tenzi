<script setup lang="ts">
/** The first published articles, on the pages where people look for help. Nothing until one is published. */
const { data: articles } = await useFetch<PublicArticleItem[]>('/api/public/articles', { default: () => [] })
const top = computed(() => articles.value.filter((item) => !item.parentId).slice(0, 5))
</script>

<template>
  <section v-if="top.length" class="space-y-3" aria-labelledby="help-heading">
    <div class="flex items-baseline justify-between gap-3">
      <h2 id="help-heading" class="title-section">Help centre</h2>
      <NuxtLink to="/help" class="inline-flex items-center gap-1 text-sm text-muted hover:text-highlighted">
        All articles <UIcon name="i-lucide-arrow-right" class="size-3.5" />
      </NuxtLink>
    </div>
    <ul class="divide-y divide-default overflow-hidden rounded-[10px] border border-default bg-default">
      <li v-for="article in top" :key="article.id">
        <NuxtLink
          :to="article.path"
          draggable="false"
          class="flex items-center gap-3 px-4 py-3 text-sm font-medium text-highlighted transition-colors hover:bg-muted"
        >
          <UIcon name="i-lucide-book-open" class="size-4 shrink-0 text-dimmed" />
          <span class="truncate">{{ article.title }}</span>
        </NuxtLink>
      </li>
    </ul>
  </section>
</template>
