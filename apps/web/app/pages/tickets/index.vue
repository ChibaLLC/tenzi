<script setup lang="ts">
import { useDebounceFn, useMounted, watchDebounced } from '@vueuse/core'
import type { TableColumn } from '@nuxt/ui'

definePageMeta({ middleware: 'auth' })

const { user, internal, staff } = useAccess()
const route = useRoute()
const router = useRouter()
const toast = useToast()

useSeoMeta({ title: () => (internal.value ? 'Tickets' : 'My tickets') })

// The same parsed filters drive the table and detail's previous/next requests.
const filters = computed(() => ticketFiltersSchema.parse(route.query))
const { state: returnState, owner } = useTicketListReturn()
const listRoot = useTemplateRef<HTMLElement>('listRoot')
const mounted = useMounted()
const scrollBody = () => listRoot.value?.closest<HTMLElement>('[data-slot="body"]')
const selected = ref<number | null>(null)
const filterKey = computed(() => JSON.stringify(ticketListQueryParams(filters.value)))
function ticketLocation(id: number) {
  return { path: `/tickets/${id}`, query: { ...ticketListQueryParams(filters.value), list: '1' } }
}
function remember(id: number) {
  returnState.value = { owner: owner.value, query: filterKey.value, top: scrollBody()?.scrollTop ?? 0, id }
}
function openTicket(id: number) {
  remember(id)
  return navigateTo(ticketLocation(id))
}

function setFilters(patch: Partial<TicketFilters>) {
  selected.value = null
  scrollBody()?.scrollTo({ top: 0 })
  void router.replace({ query: ticketListQueryParams({ ...filters.value, page: 1, ...patch }) })
}
const searchText = ref(filters.value.q ?? '')
watchDebounced(searchText, (q) => { if (q.trim() !== (filters.value.q ?? '')) setFilters({ q: q.trim() || undefined }) }, { debounce: 350 })
watch(() => filters.value.q, q => { if (searchText.value.trim() !== (q ?? '')) searchText.value = q ?? '' })

const pageSize = TICKET_PAGE_SIZE
const { data, status, refresh } = await useFetch('/api/tickets', {
  query: computed(() => ticketListRequest(filters.value, internal.value)),
  default: () => ({ items: [] as TicketDTO[], total: 0, page: 1, pageSize }),
  deep: true,
})
onMounted(() => {
  const saved = returnState.value
  if (!saved || saved.owner !== owner.value || saved.query !== filterKey.value) return
  const restore = () => {
    selected.value = saved.id
    const body = scrollBody()
    if (!body) return
    if (saved.top) body.scrollTop = saved.top
    else listRoot.value?.querySelector<HTMLElement>(`[data-ticket-row="${saved.id}"]`)?.scrollIntoView({ block: 'nearest' })
    returnState.value = null
  }
  if (status.value === 'success') nextTick(restore)
  else watch(status, (value) => { if (value === 'success') restore() }, { flush: 'post' })
})
const refreshSoon = useDebounceFn(() => refresh(), 200)
onRealtime('ticket.created', refreshSoon)
onRealtime('ticket.deleted', refreshSoon)
onRealtime('ticket.updated', refreshSoon)
onRealtime('ticket.sla', ({ ticketId, sla }) => {
  const row = data.value.items.find((t) => t.id === ticketId)
  if (row) row.sla = sla
})
onRealtimeResync(() => refresh())

const views = [
  { label: 'Active', value: 'active', icon: 'i-lucide-inbox' },
  { label: 'Mine', value: 'mine', icon: 'i-lucide-user-check' },
  { label: 'Unassigned', value: 'unassigned', icon: 'i-lucide-user-x' },
  { label: 'Public', value: 'public', icon: 'i-lucide-globe' },
  { label: 'All', value: 'all', icon: 'i-lucide-list' },
]
const activeView = computed({
  get: () => filters.value.assignee === 'me' ? 'mine' : filters.value.assignee === 'none' ? 'unassigned'
    : filters.value.visibility === 'public' ? 'public' : filters.value.status === 'all' ? 'all' : 'active',
  set: (value: string) => setFilters({
    status: value === 'all' || value === 'public' ? 'all' : undefined,
    assignee: value === 'mine' ? 'me' : value === 'unassigned' ? 'none' : undefined,
    visibility: value === 'public' ? 'public' : undefined, mine: undefined,
  }),
})
const scopeTabs = [
  { label: 'My tickets', value: 'mine', icon: 'i-lucide-inbox' },
  { label: 'Public issues', value: 'public', icon: 'i-lucide-globe' },
]
const scope = computed({
  get: () => filters.value.scope ?? 'mine',
  set: (value: string) => setFilters({ scope: value === 'public' ? 'public' : undefined, status: undefined }),
})
const statusItems = [
  { label: 'Active', value: 'active' }, { label: 'Any status', value: 'all' },
  ...TICKET_STATUSES.map((s) => ({ label: statusMeta[s].label, value: s })),
]
const statusFilter = computed({
  get: () => filters.value.status ?? (internal.value ? 'active' : 'all'),
  set: (status: TicketFilters['status']) => setFilters({ status }),
})

async function patchTicket(ticket: TicketDTO, body: Record<string, unknown>, message: (t: TicketDTO) => string, icon: string) {
  try {
    const updated = await $fetch<TicketDTO>(`/api/tickets/${ticket.id}`, { method: 'PATCH', body })
    Object.assign(ticket, updated, { creatorName: updated.creatorName ?? ticket.creatorName })
    toast.add({ title: message(updated), color: 'success', icon })
  } catch (e) {
    toast.add({ title: errorMessage(e), color: 'error' })
  }
}
const setStatus = (ticket: TicketDTO, s: TicketStatus) => patchTicket(ticket, { status: s }, () => `Ticket marked ${s.toLowerCase()}`, statusMeta[s].icon)
const assign = (ticket: TicketDTO, assigneeId: string | null) =>
  patchTicket(ticket, { assigneeId }, (t) => (assigneeId ? `Assigned to ${t.assigneeName}` : 'Unassigned'), 'i-lucide-user-check')

// Support → engineering hand-off, same as on the ticket page.
const { active: projects } = useProjects()
const handingOff = ref<number | null>(null)
// Asks first whether the thread comes along, and warns when the ticket already has a task (so the same work doesn't
// land on a board twice by accident).
const confirmHandOff = ref<{ ticket: TicketDTO; projectKey: string; projectName: string } | null>(null)
function handOff(ticket: TicketDTO, project: { key: string; name: string }) {
  confirmHandOff.value = { ticket, projectKey: project.key, projectName: project.name }
}
async function confirmedHandOff(options: { copyComments: boolean; includeNotes: boolean }) {
  const pending = confirmHandOff.value
  if (!pending) return
  await createTaskFrom(pending.ticket, pending.projectKey, options)
  confirmHandOff.value = null
}

async function createTaskFrom(ticket: TicketDTO, projectKey: string, options: { copyComments: boolean; includeNotes: boolean }) {
  handingOff.value = ticket.id
  try {
    const task = await $fetch<TaskDTO & { projectKey: string }>(`/api/tickets/${ticket.id}/task`, { method: 'POST', body: { projectKey, ...options } })
    // The table's row object isn't the reactive list item, so update the item itself.
    const item = data.value.items.find((t) => t.id === ticket.id)
    if (item) item.tasks = [...(item.tasks ?? []), { ref: task.ref, projectKey, number: task.number }]
    toast.add({
      title: `Created ${task.ref}`,
      description: ticket.title,
      icon: 'i-lucide-circle-check',
      color: 'success',
      actions: [{ label: 'Open', to: `/projects/${projectKey}/${task.number}`, variant: 'outline' }],
    })
  } catch (e) {
    toast.add({ title: errorMessage(e, 'Could not create the task'), color: 'error' })
  } finally {
    handingOff.value = null
  }
}
const hasTask = (ticket: TicketDTO) => !!ticket.tasks?.length
const taskRefs = (ticket: TicketDTO) => (ticket.tasks ?? []).map((t) => t.ref)
const openTaskItems = (ticket: TicketDTO) =>
  (ticket.tasks ?? []).map((t) => ({ label: `Open ${t.ref}`, icon: 'i-lucide-square-kanban', to: `/projects/${t.projectKey}/${t.number}` }))

// Admins and members can take a ticket; same list as the ticket page's Assignee field.
const { data: staffPeople } = await useFetch<PublicUser[]>('/api/members', { key: 'members', getCachedData: keepAcrossPages, default: () => [], immediate: staff.value })
const assignItems = (ticket: TicketDTO) => [
  ...(ticket.assigneeId ? [{ label: 'Unassign', icon: 'i-lucide-user-x', onSelect: () => assign(ticket, null) }] : []),
  ...staffPeople.value.map((p) => ({
    label: p.id === user.value?.id ? `${p.name} (you)` : p.name,
    avatar: { text: initials(p.name) },
    suffix: ticket.assigneeId === p.id ? 'Assigned' : undefined,
    disabled: ticket.assigneeId === p.id,
    onSelect: () => assign(ticket, p.id),
  })),
]

const projectChoices = (ticket: TicketDTO) =>
  projects.value.map((p) => ({ label: p.name, suffix: p.key, icon: 'i-lucide-folder-kanban', onSelect: () => handOff(ticket, p) }))
/** The folder button's menu: the ticket's tasks first (if any), then where to create one. */
const projectItems = (ticket: TicketDTO) => [
  ...(hasTask(ticket) ? [openTaskItems(ticket)] : []),
  [{ type: 'label' as const, label: hasTask(ticket) ? 'Create another task in…' : 'Create task in…' }, ...projectChoices(ticket)],
]

function actionsFor(ticket: TicketDTO) {
  return [
    TICKET_STATUSES.filter((s) => s !== ticket.status).map((s) => ({
      label: `Mark ${statusMeta[s].label.toLowerCase()}`,
      icon: statusMeta[s].icon,
      onSelect: () => setStatus(ticket, s),
    })),
    [
      ticket.assigneeId === user.value?.id
        ? { label: 'Unassign', icon: 'i-lucide-user-x', onSelect: () => assign(ticket, null) }
        : { label: 'Assign to me', icon: 'i-lucide-user-check', onSelect: () => assign(ticket, user.value!.id) },
      { label: 'Assign to', icon: 'i-lucide-users', children: assignItems(ticket) },
    ],
    [
      ticket.visibility === 'public'
        ? { label: 'Make private', icon: 'i-lucide-lock', onSelect: () => patchTicket(ticket, { visibility: 'private' }, () => 'Made private', 'i-lucide-lock') }
        : { label: 'Make public…', icon: 'i-lucide-globe', onSelect: () => openTicket(ticket.id) },
    ],
    [
      ...openTaskItems(ticket),
      ...(projects.value.length
        ? [{ label: hasTask(ticket) ? 'Create another task in…' : 'Create task in…', icon: 'i-lucide-folder-input', children: projectChoices(ticket) }]
        : []),
    ],
  ]
}

// Everything but the search sits behind **Filter**; the views above cover the common ones.
const filterCount = computed(() => summary.value.length - (filters.value.q ? 1 : 0) - (['mine', 'unassigned', 'public'].includes(activeView.value) ? 1 : 0))

// Secondary columns step aside on phones; the issue and status stay.
const desktopOnly = { class: { th: 'hidden md:table-cell', td: 'hidden md:table-cell' } }
const wideOnly = { class: { th: 'hidden xl:table-cell', td: 'hidden xl:table-cell' } }
const columns = computed<TableColumn<TicketDTO>[]>(() => [
  { accessorKey: 'reference', header: 'Number', meta: wideOnly },
  { accessorKey: 'title', header: 'Ticket' },
  { accessorKey: 'creatorName', header: 'Reporter', meta: desktopOnly },
  { accessorKey: 'assigneeName', header: 'Assignee', meta: wideOnly },
  { accessorKey: 'status', header: 'Status' },
  { accessorKey: 'updatedAt', header: 'Updated', meta: desktopOnly },
  // Row actions from small tablets up; on phones, tapping the row opens the ticket.
  ...(staff.value ? [{ id: 'actions', header: () => h('span', { class: 'sr-only' }, 'Actions'), meta: { class: { th: 'hidden sm:table-cell', td: 'hidden sm:table-cell' } } } as TableColumn<TicketDTO>] : []),
])
const viewTabsUi = {
  list: 'max-sm:w-max',
  trigger: 'max-sm:min-h-11 max-sm:min-w-11 max-sm:shrink-0 max-sm:px-1.5',
  leadingIcon: 'hidden sm:block',
  indicator: 'transition-none',
}

const assigneeFilterItems = [
  { label: 'Anyone', value: 'all', icon: 'i-lucide-users' },
  { label: 'Assigned to me', value: 'me', icon: 'i-lucide-user-check' },
  { label: 'Unassigned', value: 'none', icon: 'i-lucide-user-x' },
]
const assigneeFilter = computed({
  get: () => filters.value.assignee ?? 'all',
  set: (value: string) => setFilters({ assignee: value === 'all' ? undefined : value }),
})
const visibilityItems = [
  { label: 'Public and private', value: 'all', icon: 'i-lucide-layers' },
  { label: 'Public', value: 'public', icon: 'i-lucide-globe' },
  { label: 'Private', value: 'private', icon: 'i-lucide-lock' },
]
const visibilityFilter = computed({
  get: () => filters.value.visibility ?? 'all',
  set: (value: string) => setFilters({ visibility: TICKET_VISIBILITIES.find((v) => v === value) }),
})

const { data: labels } = await useFetch<LabelDTO[]>('/api/labels', { key: 'labels', getCachedData: keepAcrossPages, default: () => [], immediate: internal.value })
onRealtime('labels.updated', (all) => (labels.value = all))
const labelsById = computed(() => new Map(labels.value.map((l) => [l.id, l])))
const labelFilterItems = computed(() => [{ label: 'Any label', value: 0 }, ...labels.value.map((l) => ({ label: l.name, value: l.id }))])
const labelFilter = computed({
  get: () => filters.value.label ?? 0,
  set: (value: number) => setFilters({ label: value || undefined }),
})

const summary = computed(() => {
  const f = filters.value
  return [
    f.q && `Search: ${f.q}`,
    f.status && f.status !== 'active' && `Status: ${statusItems.find(item => item.value === f.status)?.label}`,
    internal.value && f.assignee && (assigneeFilterItems.find(item => item.value === f.assignee)?.label ?? 'Specific assignee'),
    internal.value && f.visibility && (f.visibility === 'public' ? 'Public only' : 'Private only'),
    internal.value && f.label && `Label: ${labelsById.value.get(f.label)?.name ?? f.label}`,
    internal.value && f.mine === 'true' && 'Opened by me',
    f.from && `From ${f.from}`, f.to && `Through ${f.to}`,
  ].filter(Boolean)
})
const hasFilters = computed(() => summary.value.length > 0)
function clearFilters() {
  searchText.value = ''
  setFilters({ status: undefined, q: undefined, from: undefined, to: undefined, assignee: undefined, visibility: undefined, label: undefined, mine: undefined })
}

const statusText: Record<TicketStatus, string> = { Open: 'text-info', Pending: 'text-warning', Resolved: 'text-success', Closed: 'text-muted' }

const emptyText = computed(() => {
  if (hasFilters.value || filters.value.status) return { title: 'No tickets match', description: 'Try a different search or filter.' }
  if (!internal.value && scope.value === 'public') return { title: 'No public issues', description: 'Known issues and announcements from the team appear here.' }
  return { title: 'No tickets yet', description: 'Tickets you open will show up here.' }
})
</script>

<template>
  <UDashboardPanel id="tickets">
    <template #header>
      <!-- People outside the team: the same names as their sidebar (My tickets, Report an issue). -->
      <AppNavbar :title="internal ? 'Tickets' : 'My tickets'">
        <template #right>
          <UButton
            to="/tickets/new"
            :icon="internal ? 'i-lucide-plus' : 'i-lucide-square-pen'"
            :label="internal ? 'New ticket' : 'Report an issue'"
            :aria-label="internal ? 'New ticket' : 'Report an issue'"
            class="max-sm:min-h-11 max-sm:min-w-11 max-sm:justify-center"
            :ui="{ label: internal ? 'hidden min-[360px]:inline' : 'hidden min-[400px]:inline' }"
          />
        </template>
      </AppNavbar>
      <UDashboardToolbar :ui="{ left: 'min-w-0' }">
        <template #left>
          <UTabs v-if="!internal" v-model="scope" :items="scopeTabs" :content="false" size="sm" variant="link" class="-mb-px max-w-full row-scroll" :ui="viewTabsUi" />
          <UTabs v-else v-model="activeView" :items="views" :content="false" size="sm" variant="link" class="-mb-px max-w-full row-scroll" :ui="viewTabsUi" />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div ref="listRoot" :data-ticket-list-ready="mounted && status === 'success' ? '' : undefined" class="space-y-4">
        <div class="flex items-center gap-2">
          <UInput v-model="searchText" icon="i-lucide-search" :maxlength="200" :placeholder="internal ? 'Search tickets or people…' : 'Search tickets…'" class="min-w-0 flex-1 sm:max-w-80" :ui="{ base: 'max-sm:min-h-11' }" aria-label="Search tickets" />
          <UPopover v-if="internal" :content="{ align: 'start' }">
            <UButton label="Filter" icon="i-lucide-list-filter" color="neutral" variant="outline" class="shrink-0 max-sm:min-h-11">
              <template v-if="filterCount > 0" #trailing>
                <span class="grid size-4.5 place-items-center rounded-full bg-primary text-[11px] font-semibold text-inverted tabular-nums">{{ filterCount }}</span>
              </template>
            </UButton>
            <template #content>
              <div class="w-[min(20rem,calc(100vw-2rem))] space-y-3 p-4">
                <UFormField label="Status"><USelect v-model="statusFilter" :items="statusItems" class="w-full max-sm:min-h-11" aria-label="Filter by status" /></UFormField>
                <UFormField label="Assignee"><USelect v-model="assigneeFilter" :items="assigneeFilterItems" class="w-full max-sm:min-h-11" aria-label="Filter by assignee" /></UFormField>
                <UFormField v-if="labels.length" label="Label"><USelect v-model="labelFilter" :items="labelFilterItems" class="w-full max-sm:min-h-11" aria-label="Filter by label" /></UFormField>
                <UFormField label="Visible to"><USelect v-model="visibilityFilter" :items="visibilityItems" class="w-full max-sm:min-h-11" aria-label="Filter by visibility" /></UFormField>
                <div class="grid grid-cols-2 gap-3">
                  <UFormField label="From date"><UInput :model-value="filters.from" type="date" class="w-full max-sm:min-h-11" @update:model-value="(v) => setFilters({ from: String(v || '') || undefined })" /></UFormField>
                  <UFormField label="To date"><UInput :model-value="filters.to" type="date" class="w-full max-sm:min-h-11" @update:model-value="(v) => setFilters({ to: String(v || '') || undefined })" /></UFormField>
                </div>
              </div>
            </template>
          </UPopover>
          <USelect v-else v-model="statusFilter" :items="statusItems" class="w-40 shrink-0 max-sm:min-h-11" aria-label="Filter by status" />
          <span v-if="status === 'success'" class="ml-auto shrink-0 text-sm text-muted tabular-nums max-sm:hidden">{{ data.total }} ticket{{ data.total === 1 ? '' : 's' }}</span>
        </div>

        <div v-if="hasFilters" class="flex flex-wrap items-center gap-2 text-sm" aria-label="Active filters">
          <span class="font-medium text-muted">Active filters</span>
          <UBadge v-for="filter in summary" :key="String(filter)" color="neutral" variant="subtle" class="max-w-full break-all" :label="String(filter)" />
          <UButton variant="ghost" color="neutral" icon="i-lucide-x" label="Clear" class="max-sm:min-h-11" @click="clearFilters" />
        </div>
        <UAlert v-if="status === 'error'" color="error" variant="subtle" title="Could not load tickets" :actions="[{ label: 'Try again', onClick: () => refresh(), class: 'max-sm:min-h-11' }]" />
        <div v-else-if="status === 'pending' && !data.items.length" class="space-y-2" aria-busy="true">
          <USkeleton v-for="n in 5" :key="n" class="h-12 w-full" />
        </div>
        <!-- Team: a dense table -->
        <UTable
          v-else-if="internal"
          :data="data.items"
          :columns="columns"
          class="flex-1"
          :ui="{ root: 'rounded-none border-0', thead: 'bg-transparent', tr: 'cursor-pointer', th: 'px-2 max-sm:px-1.5', td: 'px-2 py-2 max-sm:px-1.5' }"
          @select="(_e, row) => openTicket(row.original.id)"
        >
          <template #title-cell="{ row }">
            <div :data-ticket-row="row.original.id" class="max-w-[58vw] min-w-0 sm:max-w-[55vw] md:max-w-lg md:min-w-48 xl:max-w-2xl" :class="selected === row.original.id && 'border-s-2 border-primary ps-2'">
              <p class="flex items-center gap-2 text-[15px] font-medium tracking-[-0.01em] text-highlighted">
                <!-- In words as well as colour. -->
                <span v-if="row.original.urgency !== 'Default'" class="inline-flex shrink-0 items-center gap-0.5 text-xs" :class="row.original.urgency === 'Emergency' ? 'text-error' : 'text-warning'">
                  <UIcon name="i-lucide-flame" class="size-3.5" />{{ urgencyMeta[row.original.urgency].label }}
                </span>
                <UTooltip v-if="row.original.visibility === 'public'" text="Public">
                  <UIcon name="i-lucide-globe" class="size-4 shrink-0 text-info" aria-label="Public" />
                </UTooltip>
                <NuxtLink :to="ticketLocation(row.original.id)" class="truncate rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-primary max-sm:inline-block max-sm:min-h-11 max-sm:content-center" @click.stop="remember(row.original.id)">{{ row.original.title }}</NuxtLink>
                <span v-if="row.original.labelIds.length" class="hidden shrink-0 gap-1 font-normal tracking-normal lg:flex">
                  <template v-for="labelId in row.original.labelIds" :key="labelId">
                    <LabelChip v-if="labelsById.get(labelId)" :label="labelsById.get(labelId)!" />
                  </template>
                </span>
              </p>
              <p class="flex flex-wrap items-center gap-x-1.5 text-xs text-muted tabular-nums" :class="{ 'md:hidden': !row.original.sla?.length }">
                <span class="truncate md:hidden">{{ row.original.creatorName ?? 'Unknown' }}</span><span aria-hidden="true" class="md:hidden">·</span><span class="shrink-0 md:hidden"><NuxtTime :datetime="row.original.updatedAt ?? row.original.createdAt" relative /></span>
                <TicketSla v-if="row.original.sla?.length" :timers="row.original.sla" />
              </p>
            </div>
          </template>
          <template #reference-cell="{ row }">
            <span class="font-mono text-xs text-dimmed">{{ shortRef(row.original.reference) }}</span>
          </template>
          <template #creatorName-cell="{ row }">
            <span class="text-sm">{{ row.original.creatorName ?? '—' }}</span>
          </template>
          <template #assigneeName-cell="{ row }">
            <span v-if="row.original.assigneeName" class="flex items-center gap-2 text-sm">
              <UserAvatar :user="{ name: row.original.assigneeName, avatarUrl: staffPeople.find((p) => p.id === row.original.assigneeId)?.avatarUrl }" size="2xs" />
              {{ row.original.assigneeName }}
            </span>
            <span v-else class="text-sm text-dimmed">—</span>
          </template>
          <template #status-cell="{ row }">
            <TicketStatusBadge :status="row.original.status" />
          </template>
          <template #updatedAt-cell="{ row }">
            <NuxtTime
              :datetime="row.original.updatedAt ?? row.original.createdAt"
              relative
              :title="formatDateTime(row.original.updatedAt ?? row.original.createdAt)"
              class="text-sm whitespace-nowrap text-muted"
            />
          </template>
          <template #actions-cell="{ row }">
            <div class="flex justify-end gap-0.5" @click.stop>
              <UDropdownMenu v-if="projects.length || hasTask(row.original)" :items="projectItems(row.original)" :content="{ align: 'end' }">
                <UTooltip :text="hasTask(row.original) ? `Has task ${taskRefs(row.original).join(', ')}` : 'Create task in…'">
                  <!-- Tickets that already went to a project stand out, so they aren't handed off twice by accident. -->
                  <UButton
                    :icon="hasTask(row.original) ? 'i-lucide-folder-check' : 'i-lucide-folder-input'"
                    :color="hasTask(row.original) ? 'success' : 'neutral'"
                    :variant="hasTask(row.original) ? 'soft' : 'ghost'"
                    :loading="handingOff === row.original.id"
                    :aria-label="hasTask(row.original) ? `Tasks for ${row.original.title}: ${taskRefs(row.original).join(', ')}` : `Create a task from ${row.original.title}`"
                  />
                </UTooltip>
              </UDropdownMenu>
              <UDropdownMenu :items="actionsFor(row.original)" :content="{ align: 'end' }">
                <UButton icon="i-lucide-ellipsis-vertical" color="neutral" variant="ghost" aria-label="Ticket actions" />
              </UDropdownMenu>
            </div>
          </template>
          <template #empty>
            <UEmpty
              icon="i-lucide-ticket-x"
              :title="emptyText.title"
              :description="emptyText.description"
              :actions="hasFilters ? [] : [{ label: 'New ticket', to: '/tickets/new', icon: 'i-lucide-plus', class: 'max-sm:min-h-11' }]"
            />
          </template>
        </UTable>

        <!-- Outside the team: a simple list -->
        <template v-else>
          <ul v-if="data.items.length" class="divide-y divide-default overflow-hidden rounded-lg ring ring-default">
            <li v-for="t in data.items" :key="t.id" :data-ticket-row="t.id" :class="selected === t.id && 'border-s-2 border-primary'">
              <NuxtLink :to="ticketLocation(t.id)" @click="remember(t.id)" class="flex items-start gap-3 px-4 py-3 hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
                <UIcon :name="statusMeta[t.status].icon" class="mt-0.5 size-5 shrink-0" :class="statusText[t.status]" />
                <div class="min-w-0 flex-1">
                  <p class="flex items-center gap-1.5 font-medium text-highlighted">
                    <span class="truncate">{{ t.title }}</span>
                    <UIcon v-if="t.visibility === 'public' && scope === 'mine'" name="i-lucide-globe" class="size-4 shrink-0 text-info" aria-label="Public" />
                  </p>
                  <p class="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                    <span class="font-mono">#{{ shortRef(t.reference) }}</span>
                    <span>·</span>
                    <span>Updated <NuxtTime :datetime="t.updatedAt ?? t.createdAt" relative /></span>
                    <template v-if="t.assigneeName">
                      <span>·</span>
                      <span>Handled by {{ t.assigneeName }}</span>
                    </template>
                  </p>
                </div>
                <TicketStatusBadge :status="t.status" size="sm" class="shrink-0" />
              </NuxtLink>
            </li>
          </ul>
          <UEmpty
            v-else
            icon="i-lucide-ticket-x"
            :title="emptyText.title"
            :description="emptyText.description"
            :actions="scope === 'mine' && !hasFilters ? [{ label: 'Report an issue', to: '/tickets/new', icon: 'i-lucide-square-pen' }] : []"
          />
          <p v-if="scope === 'public'" class="text-center text-xs text-muted">
            Also on the <NuxtLink to="/issues" class="text-primary hover:underline">public issues page</NuxtLink>, which anyone can open without an account.
          </p>
        </template>

        <div v-if="status === 'success' && data.total > pageSize" class="flex justify-center border-t border-default pt-4">
          <UPagination :page="filters.page" :total="data.total" :items-per-page="pageSize" class="tabular-nums" @update:page="(p) => setFilters({ ...filters, page: p })" />
        </div>

      </div>
      <TicketHandOffConfirm
        v-if="confirmHandOff"
        :open="!!confirmHandOff"
        :existing="taskRefs(confirmHandOff.ticket)"
        :project-name="confirmHandOff.projectName"
        :loading="handingOff === confirmHandOff.ticket.id"
        @update:open="(v) => !v && (confirmHandOff = null)"
        @confirm="confirmedHandOff"
      />
    </template>
  </UDashboardPanel>
</template>
