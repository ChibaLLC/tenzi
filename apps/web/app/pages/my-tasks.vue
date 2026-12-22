<script setup lang="ts">
definePageMeta({ middleware: ['auth', 'internal'] })
useSeoMeta({ title: 'My tasks' })

const { filters, setFilters } = useTaskFilters()
const { user } = useUserSession()
const { data, status, refresh } = await useFetch('/api/tasks/mine', {
  default: () => ({ tasks: [] as TaskDTO[], projects: [] as ProjectDTO[], labels: [] as LabelDTO[] }),
})
onRealtime('task.created', (t) => t.assigneeId === user.value?.id && refresh())
onRealtime('task.updated', () => refresh())
onRealtime('task.deleted', ({ id }) => data.value.tasks.some((t) => t.id === id) && refresh())
onRealtimeResync(refresh)

const projectById = computed(() => new Map(data.value.projects.map((p) => [p.id, p])))
const labelById = computed(() => new Map(data.value.labels.map((l) => [l.id, l])))
const statusOf = (t: TaskDTO) => projectById.value.get(t.projectId)?.statuses.find((s) => s.id === t.statusId)

/** Kaneo-style buckets by due date. */
const groups = computed(() => {
  const buckets: Record<string, { label: string; icon: string; tasks: TaskDTO[] }> = {
    overdue: { label: 'Overdue', icon: 'i-lucide-alarm-clock-off', tasks: [] },
    soon: { label: 'Due soon', icon: 'i-lucide-alarm-clock', tasks: [] },
    later: { label: 'Later', icon: 'i-lucide-calendar', tasks: [] },
    none: { label: 'No due date', icon: 'i-lucide-calendar-off', tasks: [] },
  }
  for (const t of data.value.tasks.filter(t => !filters.value.origin || t.ticketId)) buckets[dueState(t.dueDate) ?? 'none']!.tasks.push(t)
  for (const b of Object.values(buckets)) b.tasks.sort((a, z) => priorityMeta[z.priority].rank - priorityMeta[a.priority].rank)
  return Object.values(buckets).filter((b) => b.tasks.length)
})

/** Null while it loads or when it failed, so the heading never claims you have nothing to do. */
const taskCount = computed(() => (status.value === 'success' ? groups.value.reduce((n, g) => n + g.tasks.length, 0) : null))

const open = ref<{ id: number; key: string } | null>(null)
</script>

<template>
  <UDashboardPanel id="my-tasks">
    <template #header>
      <AppNavbar title="My tasks" />
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-4xl space-y-8">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 class="title-page">{{ taskCount === null ? 'Your tasks' : taskCount === 1 ? 'One task for you' : taskCount ? `${taskCount} tasks for you` : 'All clear' }}</h2>
          <UButton
            label="From a ticket"
            icon="i-lucide-ticket"
            color="neutral"
            :variant="filters.origin ? 'soft' : 'outline'"
            :aria-pressed="!!filters.origin"
            class="max-sm:min-h-11"
            @click="setFilters({ origin: filters.origin ? undefined : 'ticket' })"
          />
        </div>
        <UAlert v-if="status === 'error'" color="error" variant="subtle" title="Could not load your tasks" :actions="[{ label: 'Try again', onClick: () => refresh(), class: 'max-sm:min-h-11' }]" />
        <div v-else-if="status === 'pending'" class="space-y-2" role="status">
          <span class="sr-only">Loading your tasks</span>
          <USkeleton v-for="row in 4" :key="row" class="h-12 w-full motion-reduce:animate-none" />
        </div>
        <UEmpty v-else-if="!groups.length && filters.origin" icon="i-lucide-ticket" title="No tasks from tickets" :actions="[{ label: 'Show all tasks', onClick: () => setFilters({ origin: undefined }), class: 'max-sm:min-h-11' }]" />
        <UEmpty v-else-if="!groups.length" icon="i-lucide-party-popper" title="Nothing assigned to you" description="Open tasks assigned to you across all projects show up here." :actions="[{ label: 'Browse projects', to: '/projects', class: 'max-sm:min-h-11' }]" />

        <section v-for="group in status === 'success' ? groups : []" :key="group.label" class="space-y-2">
          <h2 class="flex items-center gap-2 title-group">
            <UIcon :name="group.icon" class="size-4 text-muted" />
            {{ group.label }}
            <UBadge :label="String(group.tasks.length)" color="neutral" variant="subtle" size="sm" class="tabular-nums" />
          </h2>
          <ul class="divide-y divide-default panel">
            <li v-for="t in group.tasks" :key="t.id">
              <button
                type="button"
                class="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-sm:min-h-11 sm:gap-3 sm:px-4"
                @click="open = { id: t.id, key: projectById.get(t.projectId)!.key }"
              >
                <UIcon :name="priorityMeta[t.priority].icon" class="size-4 shrink-0" :class="priorityMeta[t.priority].class" :aria-label="priorityMeta[t.priority].label" role="img" />
                <span class="shrink-0 font-mono text-xs text-muted sm:w-16">{{ t.ref }}</span>
                <span class="min-w-0 flex-1 text-[15px] font-medium tracking-[-0.01em] text-highlighted">
                  <span class="block truncate">{{ t.title }}</span>
                  <ProjectOriginBadge v-if="t.ticketId" />
                </span>
                <span class="hidden items-center gap-1 sm:flex">
                  <span v-for="id in t.labelIds" :key="id" class="rounded px-1.5 py-0.5 text-[11px]" :class="[color(labelById.get(id)?.color).soft, color(labelById.get(id)?.color).text]">
                    {{ labelById.get(id)?.name }}
                  </span>
                </span>
                <span class="hidden items-center gap-1.5 text-xs text-muted md:flex">
                  <span class="size-2 rounded-full" :class="color(statusOf(t)?.color).dot" />
                  {{ statusOf(t)?.name }}
                </span>
                <span
                  v-if="t.dueDate"
                  class="shrink-0 text-right text-xs tabular-nums sm:w-16"
                  :class="dueState(t.dueDate) === 'overdue' ? 'text-error' : dueState(t.dueDate) === 'soon' ? 'text-warning' : 'text-muted'"
                >
                  {{ formatDay(t.dueDate) }}
                </span>
                <span class="hidden w-20 shrink-0 items-center justify-end gap-1.5 text-xs text-muted sm:flex">
                  <span class="size-2 rounded-sm" :class="color(projectById.get(t.projectId)?.color).dot" />
                  <span class="truncate">{{ projectById.get(t.projectId)?.key }}</span>
                </span>
              </button>
            </li>
          </ul>
        </section>
      </div>
      <ProjectTaskPanel :task-id="open?.id ?? null" :project-key="open?.key ?? ''" @close="open = null" />
    </template>
  </UDashboardPanel>
</template>
