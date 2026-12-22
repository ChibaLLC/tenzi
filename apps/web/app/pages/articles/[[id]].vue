<script setup lang="ts">
import { watchDebounced } from '@vueuse/core'

// The team's knowledge base: every article on the left, the open one beside it.
// One key, so the list stays put while going from article to article.
definePageMeta({ middleware: ['auth', 'internal'], key: 'articles' })
useSeoMeta({ title: 'Knowledge base' })

const route = useRoute()
const toast = useToast()
const { staff } = useAccess()
const id = computed(() => Number(route.params.id) || null)

const { items, status, tree, refresh, create, move } = useArticles()
const open = useOpenArticles()
const { data: people } = await useFetch<PublicUser[]>('/api/members', {
  key: 'members',
  getCachedData: keepAcrossPages,
  default: () => [],
})
await refresh()

// The open article is always in sight in the list.
watch(
  [id, items],
  () => {
    const parents: number[] = []
    let at = items.value.find((item) => item.id === id.value)?.parentId
    while (at && !parents.includes(at)) {
      parents.push(at)
      at = items.value.find((item) => item.id === at)?.parentId
    }
    if (parents.some((parent) => !open.value.includes(parent))) open.value = [...new Set([...open.value, ...parents])]
  },
  { immediate: true },
)

// A teammate's save or publish changes one row; anything else loads the list again.
onRealtime('article.updated', (change) => {
  const next = applyArticleChange(items.value, change)
  if (next) items.value = next
  else refresh()
})
onRealtimeResync(refresh)

const search = ref('')
const found = ref<ArticleItem[] | null>(null)
watchDebounced(
  search,
  async (value) => {
    const q = value.trim()
    if (!q) {
      found.value = null
      return
    }
    const hits = await $fetch<ArticleItem[]>('/api/articles', { query: { q } }).catch(() => [])
    if (search.value.trim() === q) found.value = hits
  },
  { debounce: 250 },
)

const creating = ref(false)
async function add(parentId: number | null) {
  creating.value = true
  try {
    const article = await create(parentId)
    await navigateTo(`/articles/${article.id}`)
  } catch (error) {
    toast.add({ title: errorMessage(error, 'Couldn’t add an article'), color: 'error' })
  } finally {
    creating.value = false
  }
}

const moving = ref<number | null>(null)
async function place(moved: number, parentId: number | null, index: number) {
  try {
    await move(moved, parentId, index)
  } catch (error) {
    toast.add({ title: errorMessage(error, 'Couldn’t move the article'), color: 'error' })
  }
}
/** One up or down, from the row's menu: the keyboard's way to change the order. */
function shift(moved: number, by: -1 | 1) {
  const to = shiftPlace(items.value, moved, by)
  if (to) place(moved, to.parentId, to.index)
}
function drop(moved: number, target: number, where: ArticleDropPlace) {
  const to = dropPlace(items.value, moved, target, where)
  if (to) place(moved, to.parentId, to.index)
}
const dragging = useState<number | null>('article-dragging', () => null)
/** Dropped under the list: last at the top level. */
function dropLast() {
  const moved = dragging.value
  dragging.value = null
  if (moved !== null) place(moved, null, 100_000)
}

const removing = ref<number | null>(null)
const deleted = useDeletedArticles()
const removal = computed(() => {
  const article = items.value.find((item) => item.id === removing.value)
  if (!article) return null
  const inside = articleFamily(items.value, article.id).size - 1
  const what = inside
    ? `The article, ${inside === 1 ? 'the one' : `the ${inside}`} inside it and their files`
    : 'The article and its files'
  return { title: `Delete “${article.title || 'Untitled'}”?`, text: `${what} are removed for good.` }
})
const deleting = ref(false)
async function remove() {
  const target = removing.value
  if (!target) return
  deleting.value = true
  try {
    await $fetch(`/api/articles/${target}`, { method: 'DELETE' })
    const gone = articleFamily(items.value, target)
    deleted.value = [...deleted.value, ...gone]
    items.value = items.value.filter((item) => !gone.has(item.id))
    removing.value = null
    if (id.value && gone.has(id.value)) await navigateTo('/articles')
  } catch (error) {
    toast.add({ title: errorMessage(error, 'Couldn’t delete the article'), color: 'error' })
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="articles" :ui="{ body: 'flex-row gap-0 sm:gap-0 p-0 sm:p-0 overflow-hidden' }">
    <template #header>
      <AppNavbar title="Knowledge base" />
    </template>

    <template #body>
      <aside
        class="min-h-0 w-full flex-col border-default lg:flex lg:w-72 lg:shrink-0 lg:border-e"
        :class="id ? 'hidden' : 'flex'"
        aria-label="Articles"
      >
        <div class="flex gap-1.5 p-3">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            placeholder="Search articles…"
            size="sm"
            class="min-w-0 flex-1"
            :ui="{ base: 'max-lg:min-h-11' }"
            aria-label="Search articles"
          >
            <template v-if="search" #trailing>
              <UButton
                icon="i-lucide-x"
                color="neutral"
                variant="link"
                size="xs"
                aria-label="Clear search"
                @click="search = ''"
              />
            </template>
          </UInput>
          <UButton
            v-if="staff"
            icon="i-lucide-plus"
            color="neutral"
            variant="outline"
            size="sm"
            square
            aria-label="New article"
            title="New article"
            class="max-lg:size-11 max-lg:justify-center"
            :loading="creating"
            @click="add(null)"
          />
        </div>
        <nav class="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3" aria-label="All articles">
          <UAlert
            v-if="status === 'error'"
            color="error"
            variant="subtle"
            title="Couldn’t load the articles"
            :actions="[{ label: 'Try again', onClick: () => void refresh() }]"
          />
          <template v-else-if="found">
            <NuxtLink
              v-for="item in found"
              :key="item.id"
              :to="`/articles/${item.id}`"
              class="flex items-center rounded-lg px-2 py-1.5 text-[13.5px] hover:bg-elevated/60 max-lg:min-h-11"
              :class="id === item.id ? 'bg-elevated font-medium text-highlighted' : 'text-default'"
            >
              <span class="truncate">{{ item.title || 'Untitled' }}</span>
            </NuxtLink>
            <p v-if="!found.length" class="px-2 py-1.5 text-sm text-muted" role="status">No articles match.</p>
          </template>
          <template v-else>
            <ArticleTree
              :nodes="tree"
              :selected="id"
              :editable="staff"
              @create="add"
              @move="moving = $event"
              @remove="removing = $event"
              @drop="drop"
              @shift="shift"
            />
            <div
              class="min-h-8 flex-1"
              @dragover="dragging !== null && $event.preventDefault()"
              @drop.prevent="dropLast"
            />
          </template>
        </nav>
      </aside>

      <section class="min-h-0 min-w-0 flex-1 flex-col lg:flex" :class="id ? 'flex' : 'hidden'" aria-label="Article">
        <Suspense v-if="id" :key="id">
          <ArticleDetail
            :id="id"
            :editable="staff"
            :people="people"
            @create="add"
            @move="moving = $event"
            @remove="removing = $event"
          />
          <template #fallback>
            <div class="mx-auto w-full max-w-3xl space-y-3 px-4 py-20 sm:px-10" role="status">
              <span class="sr-only">Loading the article</span>
              <USkeleton class="h-7 w-1/2 motion-reduce:animate-none" />
              <USkeleton v-for="line in 3" :key="line" class="h-4 w-full motion-reduce:animate-none" />
            </div>
          </template>
        </Suspense>
        <UEmpty
          v-else
          variant="naked"
          icon="i-lucide-book-open"
          :title="items.length ? 'Pick an article' : 'No articles yet'"
          description="Write down what the team knows, and publish the articles customers should read."
          :actions="
            staff
              ? [
                  {
                    label: 'New article',
                    icon: 'i-lucide-plus',
                    color: items.length ? 'neutral' : 'primary',
                    variant: items.length ? 'outline' : 'solid',
                    loading: creating,
                    onClick: () => void add(null),
                  },
                ]
              : []
          "
          class="flex-1"
        />
      </section>

      <ArticleMoveModal :id="moving" @close="moving = null" />
      <UModal
        :open="removing !== null"
        :title="removal?.title"
        :description="removal?.text"
        @update:open="(value: boolean) => !value && (removing = null)"
      >
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton color="neutral" variant="ghost" label="Keep it" @click="removing = null" />
            <UButton color="error" icon="i-lucide-trash-2" label="Delete" :loading="deleting" @click="remove" />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
