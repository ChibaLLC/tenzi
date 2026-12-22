<script setup lang="ts">
// One published article. The number at the end of the address finds it, whatever the words before it say.
definePageMeta({
  middleware: [
    () => {
      const { loggedIn, user } = useUserSession()
      setPageLayout(!loggedIn.value || user.value?.isGuest ? 'public' : 'default')
    },
  ],
})

const route = useRoute()
const id = articleIdFromSlug(String(route.params.slug))
const missing = () =>
  createError({ status: 404, message: 'This article does not exist or is no longer public', fatal: true })
if (!id) throw missing()

const [{ data: article, error }, { data: all }] = await Promise.all([
  useFetch<PublicArticleDTO>(`/api/public/articles/${id}`),
  useFetch<PublicArticleItem[]>('/api/public/articles', { default: () => [] }),
])
if (error.value || !article.value) {
  if (error.value && error.value.statusCode !== 404) throw error.value
  throw missing()
}
// The title changed since the link was made: go to today's address. Not for good (301): the title may change back, and
// a browser that kept the old redirect would then go round in circles.
if (article.value.path !== decodeURI(route.path)) {
  await navigateTo(article.value.path, { redirectCode: 302, replace: true })
}

const parent = computed(() => all.value.find((item) => item.id === article.value?.parentId))
const inside = computed(() => {
  const family = articleFamily(all.value, id)
  return articleTree(all.value.filter((item) => item.id !== id && family.has(item.id)))
})
const description = computed(() =>
  (article.value?.body ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)|\]\([^)]*\)|[#*_`>[\]\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160),
)
useSeoMeta({
  title: () => article.value?.title,
  ogTitle: () => article.value?.title,
  description,
  ogDescription: description,
  ogType: 'article',
})
</script>

<template>
  <ArticlePublicPage>
    <article v-if="article">
      <NuxtLink
        :to="parent?.path ?? '/help'"
        class="inline-flex items-center gap-1 text-sm text-muted hover:text-highlighted max-sm:min-h-11"
      >
        <UIcon name="i-lucide-arrow-left" class="size-4" />{{ parent?.title ?? 'Help centre' }}
      </NuxtLink>
      <h1 class="title-page mt-4 break-words">{{ article.title }}</h1>
      <MDC v-if="article.body" :value="article.body" :parser-options="userMarkdown" class="mt-4 break-words" />
      <ArticleLinks v-if="inside.length" :nodes="inside" class="mt-6 border-t border-default pt-4" />
      <p class="mt-10 border-t border-default pt-4 text-sm text-muted">
        Didn’t find the answer?
        <NuxtLink to="/tickets/new" class="text-primary underline">Report an issue</NuxtLink>
      </p>
    </article>
  </ArticlePublicPage>
</template>
