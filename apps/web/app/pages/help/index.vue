<script setup lang="ts">
import { watchDebounced } from '@vueuse/core'

// Every published article. Signed-in people stay in the app; visitors and guests get the public site.
definePageMeta({
  middleware: [
    () => {
      const { loggedIn, user } = useUserSession()
      setPageLayout(!loggedIn.value || user.value?.isGuest ? 'public' : 'default')
    },
  ],
})
useSeoMeta({ title: 'Help centre', description: 'Answers and guides from the team.' })

const {
  data: articles,
  error,
  refresh,
} = await useFetch<PublicArticleItem[]>('/api/public/articles', { default: () => [] })
const search = ref('')
const found = ref<PublicArticleItem[] | null>(null)
watchDebounced(
  search,
  async (value) => {
    const q = value.trim()
    if (!q) {
      found.value = null
      return
    }
    const hits = await $fetch<PublicArticleItem[]>('/api/public/articles', { query: { q } }).catch(() => [])
    if (search.value.trim() === q) found.value = hits
  },
  { debounce: 250 },
)
const shown = computed(() => articleTree(found.value ?? articles.value))
</script>

<template>
  <ArticlePublicPage>
    <template #hero="{ heading }">
      <h1 :class="heading">Help centre</h1>
      <UInput
        v-if="!error && articles.length"
        v-model="search"
        icon="i-lucide-search"
        size="xl"
        placeholder="Search articles…"
        class="mt-6 w-full"
        aria-label="Search articles"
      />
    </template>
    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      title="Couldn’t load the articles"
      :actions="[{ label: 'Try again', onClick: () => void refresh() }]"
    />
    <template v-else-if="articles.length">
      <ArticleLinks v-if="shown.length" :nodes="shown" />
      <p v-if="found && !found.length" class="text-sm text-muted" role="status">No articles match. Try other words.</p>
    </template>
    <UEmpty
      v-else
      icon="i-lucide-book-open"
      title="No articles yet"
      description="Answers appear here when the team publishes them."
      :actions="[{ label: 'Report an issue', to: '/tickets/new', color: 'neutral', variant: 'outline' }]"
    />
  </ArticlePublicPage>
</template>
