<script setup lang="ts">
import { z } from 'zod'
import { useDebounceFn, watchDebounced } from '@vueuse/core'

/**
 * Chats: every customer chat people outside the team started. Any admin or member can reply, assign,
 * close and turn one into a ticket; viewers read along. The selected conversation lives in the URL (`?c=<id>`).
 */
definePageMeta({ middleware: ['auth', 'internal'] })
useSeoMeta({ title: 'Chats' })

const route = useRoute()
const router = useRouter()

const VIEWS = ['open', 'mine', 'unassigned', 'closed', 'all'] as const
type View = (typeof VIEWS)[number]
const filtersSchema = z.object({
  view: z.enum(VIEWS).catch('open').default('open'),
  q: z.string().trim().max(200).optional().catch(undefined),
  c: z.coerce.number().int().positive().optional().catch(undefined),
})
const filters = computed(() => filtersSchema.parse(route.query))
const selectedId = computed(() => filters.value.c ?? null)

function setQuery(patch: Partial<{ view: View; q: string | undefined; c: number | null }>) {
  const next = { ...filters.value, ...patch }
  const query: Record<string, string> = {}
  if (next.view !== 'open') query.view = next.view
  if (next.q) query.q = next.q
  if (next.c) query.c = String(next.c)
  router.replace({ query })
}

const searchText = ref(filters.value.q ?? '')
watch(() => filters.value.q, q => { if (searchText.value.trim() !== (q ?? '')) searchText.value = q ?? '' })
watchDebounced(searchText, (q) => {
  if (q.trim() !== (filters.value.q ?? '')) setQuery({ q: q.trim() || undefined })
}, { debounce: 300 })

const pageSize = ref(50)
const apiQuery = computed(() => {
  const view = filters.value.view
  return {
    status: view === 'closed' ? 'closed' : view === 'all' ? 'all' : 'open',
    assignee: view === 'mine' ? 'me' : view === 'unassigned' ? 'none' : undefined,
    q: filters.value.q || undefined,
    pageSize: pageSize.value,
  }
})
const { data, status, refresh } = await useFetch<ConversationPage>('/api/conversations', {
  query: apiQuery,
  default: () => ({ items: [], total: 0, page: 1, pageSize: 50 }),
  deep: true,
})
const { data: staff } = await useFetch<PublicUser[]>('/api/members', { key: 'members', getCachedData: keepAcrossPages, default: () => [] })
const { stats, refresh: refreshStats } = useSupportInbox()
onMounted(refreshStats)

const refreshSoon = useDebounceFn(() => refresh(), 400)
onRealtime('conversation.updated', (conversation) => {
  const item = data.value.items.find((c) => c.id === conversation.id)
  if (item) Object.assign(item, { ...conversation, unread: item.unread })
  refreshSoon()
})
onRealtime('conversation.message', refreshSoon)
onRealtime('conversation.read', refreshSoon)
onRealtimeResync(() => refresh())

/** The detail pane changed something (assignment, status, read, ticket): reflect it without waiting for the server. */
function onChanged(conversation: ConversationDTO) {
  const item = data.value.items.find((c) => c.id === conversation.id)
  if (item) Object.assign(item, conversation)
  refreshStats()
  refreshSoon()
}

const tabs = computed(() => [
  { label: 'Open', value: 'open', badge: status.value === 'success' && stats.value.open ? String(stats.value.open) : undefined },
  { label: 'Mine', value: 'mine', badge: status.value === 'success' && stats.value.mine ? String(stats.value.mine) : undefined },
  { label: 'Unassigned', value: 'unassigned', badge: status.value === 'success' && stats.value.unassigned ? String(stats.value.unassigned) : undefined },
  { label: 'Closed', value: 'closed' },
])
const activeTab = computed({
  get: () => filters.value.view,
  set: (value: string) => setQuery({ view: VIEWS.find((v) => v === value) ?? 'open' }),
})

/** Nothing open yet: offer the chat that has waited longest for an answer. */
const waiting = computed(() =>
  data.value.items
    .filter((c) => c.status === 'open' && (c.unread > 0 || !c.assigneeId) && c.preview && !c.preview.fromTeam && c.lastMessageAt)
    .sort((a, b) => +new Date(a.lastMessageAt!) - +new Date(b.lastMessageAt!)),
)

const emptyText = computed(() => {
  if (filters.value.q) return { title: 'No matches', description: 'Try a name, email, subject or words from a message.' }
  switch (filters.value.view) {
    case 'mine':
      return { title: 'Nothing assigned to you', description: 'Pick up a chat from Unassigned.' }
    case 'unassigned':
      return { title: 'Everything is assigned', description: 'Every open chat has an owner.' }
    case 'closed':
      return { title: 'No closed chats', description: 'Closed chats show up here.' }
    default:
      return { title: 'No open chats', description: 'When someone outside the team starts a chat, it lands here.' }
  }
})
const emptyActions = computed(() => {
  if (filters.value.q) return [{ label: 'Clear search', onClick: () => (searchText.value = ''), class: 'max-sm:min-h-11' }]
  if (filters.value.view === 'open') return []
  return [{ label: 'Show open chats', onClick: () => setQuery({ view: 'open' }), class: 'max-sm:min-h-11' }]
})
</script>

<template>
  <UDashboardPanel id="conversations" :ui="{ body: 'flex-row gap-0 sm:gap-0 p-0 sm:p-0 overflow-hidden' }">
    <template #header>
      <AppNavbar title="Chats">
        <template #title>
          <span>Chats</span>
          <span class="ml-2 hidden text-sm font-normal tracking-normal text-muted sm:inline">Customer chats</span>
        </template>
      </AppNavbar>
    </template>

    <template #body>
      <!-- List -->
      <aside class="min-h-0 w-full flex-col border-default lg:flex lg:w-96 lg:shrink-0 lg:border-e" :class="selectedId ? 'hidden' : 'flex'" aria-label="Chats">
        <div class="space-y-2 border-b border-default p-3">
          <UTabs v-model="activeTab" :items="tabs" :content="false" size="xs" variant="link" class="w-full overflow-x-auto" :ui="{ list: 'max-sm:w-max', trigger: 'max-sm:min-h-11 max-sm:min-w-11 max-sm:shrink-0 tabular-nums', indicator: 'transition-none' }" />
          <UInput v-model="searchText" icon="i-lucide-search" placeholder="Search name, email, subject, message…" size="sm" class="w-full" :ui="{ base: 'max-sm:min-h-11' }" aria-label="Search chats">
            <template v-if="searchText" #trailing>
              <UButton icon="i-lucide-x" color="neutral" variant="link" size="xs" aria-label="Clear search" class="max-sm:size-11 max-sm:justify-center" @click="searchText = ''" />
            </template>
          </UInput>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          <UAlert v-if="status === 'error'" color="error" variant="subtle" title="Could not load chats" :actions="[{ label: 'Try again', onClick: () => refresh(), class: 'max-sm:min-h-11' }]" class="m-3" />
          <div v-else-if="status === 'pending' && !data.items.length" class="space-y-2 p-3" role="status">
            <span class="sr-only">Loading chats</span>
            <USkeleton v-for="row in 4" :key="row" class="h-16 w-full motion-reduce:animate-none" />
          </div>
          <UEmpty v-else-if="!data.items.length" icon="i-lucide-inbox" :title="emptyText.title" :description="emptyText.description" :actions="emptyActions" class="py-14" />
          <template v-else>
            <ConversationListItem v-for="c in data.items" :key="c.id" :conversation="c" :selected="c.id === selectedId" />
            <div v-if="data.total > data.items.length" class="p-3">
              <UButton block color="neutral" variant="ghost" label="Load more" :loading="status === 'pending'" class="max-sm:min-h-11" @click="pageSize += 50" />
            </div>
          </template>
        </div>
      </aside>

      <!-- Thread -->
      <section class="min-h-0 min-w-0 flex-1 flex-col lg:flex" :class="selectedId ? 'flex' : 'hidden'" aria-label="Chat">
        <ConversationDetail v-if="selectedId" :id="selectedId" :staff="staff" @back="setQuery({ c: null })" @changed="onChanged" />
        <div v-else-if="waiting[0]" class="flex flex-1 flex-col justify-center gap-5 bg-muted p-10 xl:p-16">
          <p class="title-page max-w-lg sm:text-[2.25rem]">{{ waiting[0].customer.name }} has waited longest</p>
          <blockquote class="line-clamp-4 max-w-lg text-lg leading-relaxed text-toned">“{{ waiting[0].preview!.body }}”</blockquote>
          <div class="flex items-center gap-4">
            <UButton size="lg" label="Open the chat" @click="setQuery({ c: waiting[0].id })" />
            <span class="text-sm text-muted">Wrote <NuxtTime :datetime="waiting[0].lastMessageAt!" relative /></span>
          </div>
        </div>
        <div v-else class="flex flex-1 flex-col justify-center gap-2 bg-muted p-10 xl:p-16">
          <p class="title-page sm:text-[2.25rem]">Nobody is waiting</p>
          <p class="max-w-md text-muted">Pick a chat on the left to read it. New ones show up there by themselves.</p>
        </div>
      </section>
    </template>
  </UDashboardPanel>
</template>
