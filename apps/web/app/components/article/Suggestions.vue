<script setup lang="ts">
import { watchDebounced } from '@vueuse/core'

/** Up to three published articles that may answer what somebody is about to ask. Nothing when there are none. */
const props = defineProps<{ question: string }>()
const { url } = useSitePaths()
const found = ref<PublicArticleItem[]>([])
const asked = computed(() => props.question.trim().slice(0, 200))

watchDebounced(
  asked,
  async (question) => {
    const hits =
      question.length < 4
        ? []
        : await $fetch<PublicArticleItem[]>('/api/public/articles', { query: { question } }).catch(() => [])
    if (question === asked.value) found.value = hits
  },
  { debounce: 500 },
)
</script>

<template>
  <div v-if="found.length" class="text-left text-sm" role="status">
    <p class="text-muted">This may help:</p>
    <ul>
      <li v-for="article in found" :key="article.id">
        <a
          :href="url(article.path)"
          target="_blank"
          rel="noopener"
          class="inline-flex items-center gap-1.5 py-1 text-primary hover:underline max-sm:min-h-11"
        >
          <UIcon name="i-lucide-book-open" class="size-4 shrink-0" />{{ article.title }}
        </a>
      </li>
    </ul>
  </div>
</template>
