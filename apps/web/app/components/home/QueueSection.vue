<script setup lang="ts">
/**
 * One list on the team's Home (components/home/Team.vue): a header with the real total and a link to the full list,
 * then rows. Loading shows skeletons and a failed request an error, never the empty line. On phones only the first
 * 3 rows show until **Show all**. Rows that can be taken get a **Take** button (staff only); `take` does the claim.
 */
const props = defineProps<{
  id: string
  title: string
  icon: string
  items: QueueItem[]
  total: number
  /** The full list, when this one is capped or has a page of its own. */
  more?: { label: string; to: string } | null
  empty: string
  loading?: boolean
  failed?: boolean
  /** Offer Take on each row. */
  takeable?: boolean
  taking?: string | null
  /** Starts closed; the header opens it (Waiting on others). */
  collapsible?: boolean
}>()
const emit = defineEmits<{
  take: [item: QueueItem]
  focus: [item: QueueItem]
  dismiss: [item: QueueItem]
  open: [item: QueueItem]
}>()
defineSlots<{ filters?: () => unknown; default?: () => unknown }>()

const expanded = ref(false)
const open = ref(!props.collapsible)
const KIND = {
  ticket: { icon: 'i-lucide-life-buoy', label: 'Ticket' },
  chat: { icon: 'i-lucide-messages-square', label: 'Chat' },
  task: { icon: 'i-lucide-square-check-big', label: 'Task' },
  mention: { icon: 'i-lucide-at-sign', label: 'Mention' },
} as const
function openMention(event: MouseEvent, item: QueueItem) {
  if (
    !item.to ||
    !item.mentions ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    event.button !== 0
  )
    return
  event.preventDefault()
  emit('open', item)
}
const link = resolveComponent('NuxtLink')
const hiddenOnPhones = computed(() => Math.max(0, props.items.length - 3))
</script>

<template>
  <section
    class="panel min-w-0"
    :aria-labelledby="`q-${id}`"
    :data-queue="id"
    :data-queue-state="loading ? 'loading' : failed ? 'failed' : items.length || total ? 'ready' : 'empty'"
  >
    <header
      class="flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1 px-5 py-2.5 max-sm:px-4"
    >
      <h2 :id="`q-${id}`" class="title-section">
        <button
          v-if="collapsible"
          type="button"
          class="inline-flex min-h-8 items-center gap-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-primary max-sm:min-h-11"
          :aria-expanded="open"
          :aria-controls="`q-${id}-body`"
          @click="open = !open"
        >
          {{ title }}
          <UIcon :name="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" class="size-4 text-muted" />
        </button>
        <template v-else>{{ title }}</template>
      </h2>
      <span
        v-if="!loading && !failed && total"
        class="text-lg font-bold tracking-[-0.02em] text-dimmed tabular-nums"
        :aria-label="`${total} in total`"
        >{{ total }}</span
      >
      <slot name="filters" />
      <ULink
        v-if="more"
        :to="more.to"
        class="ml-auto inline-flex min-h-8 items-center gap-1 text-xs text-muted hover:text-highlighted max-sm:min-h-11"
      >
        {{ more.label }} <UIcon name="i-lucide-arrow-right" class="size-3.5" />
      </ULink>
    </header>

    <div v-if="open" :id="`q-${id}-body`">
      <div v-if="loading" class="space-y-px border-t border-default px-5 max-sm:px-4" aria-busy="true" :aria-label="`Loading ${title}`">
        <div v-for="n in 3" :key="n" class="flex items-center gap-3 py-3">
          <USkeleton class="size-8 rounded-lg" />
          <div class="flex-1 space-y-1.5"><USkeleton class="h-3.5 w-2/3" /><USkeleton class="h-3 w-1/3" /></div>
        </div>
      </div>
      <p v-else-if="failed" class="flex items-center gap-2 border-t border-default px-5 py-5 text-sm text-muted max-sm:px-4">
        <UIcon name="i-lucide-cloud-off" class="size-4" /> Couldn’t load this list.
      </p>
      <p v-else-if="!items.length" class="flex items-center gap-2 border-t border-default px-5 py-5 text-sm text-dimmed max-sm:px-4">
        <UIcon name="i-lucide-check" class="size-4" />
        {{ total ? 'More items are available in the full list.' : empty }}
      </p>
      <ul v-else class="divide-y divide-default border-t border-default">
        <li
          v-for="(item, i) in items"
          :key="item.key"
          class="relative flex items-center"
          :class="{ 'max-sm:hidden': !expanded && i >= 3 }"
          data-queue-row
          :data-key="item.key"
        >
          <component
            :is="item.to ? link : 'div'"
            :to="item.to ?? undefined"
            @click.capture="openMention($event, item)"
            class="flex min-w-0 flex-1 items-center gap-3 px-5 py-3 outline-none hover:bg-elevated focus-visible:bg-elevated max-sm:min-h-14 max-sm:px-4"
            :data-queue-link="item.to ? '' : undefined"
            @focus="emit('focus', item)"
          >
            <span class="grid size-5 shrink-0 place-items-center text-dimmed">
              <UIcon :name="KIND[item.kind].icon" class="size-4" />
              <span class="sr-only">{{ KIND[item.kind].label }}</span>
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-1.5">
                <!-- Urgency in words as well as colour. -->
                <span
                  v-if="item.urgency"
                  class="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-error"
                >
                  <UIcon name="i-lucide-flame" class="size-3.5" />{{ item.urgency }}
                </span>
                <span class="truncate text-[15px] font-medium tracking-[-0.01em] text-highlighted">{{ item.title }}</span>
                <span
                  v-if="item.unread"
                  class="shrink-0 rounded-full bg-primary px-1.5 text-[11px] leading-4 font-medium text-inverted tabular-nums"
                  :aria-label="`${item.unread} unread`"
                  >{{ item.unread }}</span
                >
              </span>
              <span class="flex items-center gap-1.5 text-xs text-muted">
                <span v-if="item.ref" class="shrink-0 font-mono text-dimmed">{{ item.ref }}</span>
                <span v-if="item.ref && item.meta" aria-hidden="true">·</span>
                <span class="truncate" :class="{ 'font-medium text-error': item.overdue }"
                  >{{ item.meta }}
                  <NuxtTime
                    v-if="item.due && item.meta !== 'Due today'"
                    :datetime="`${item.due}T00:00:00Z`"
                    month="short"
                    day="numeric"
                    time-zone="UTC"
                /></span>
                <span
                  v-if="item.mentions && item.kind !== 'mention'"
                  class="inline-flex shrink-0 items-center gap-0.5 text-warning"
                >
                  <span aria-hidden="true">·</span><UIcon name="i-lucide-at-sign" class="size-3" />mentioned you
                </span>
              </span>
            </span>
            <!-- What can be taken is always open, so its title gets the room instead. -->
            <TicketStatusBadge v-if="item.status && !takeable" :status="item.status" size="sm" class="hidden md:inline-flex" />
            <!-- How long it has waited. Tasks show their date in the row instead; on phones, Take needs the room. -->
            <span
              class="w-16 shrink-0 text-right text-xs whitespace-nowrap text-dimmed tabular-nums"
              :class="{ 'max-sm:hidden': takeable }"
            >
              <NuxtTime v-if="item.kind !== 'task'" :datetime="item.at" relative relative-style="narrow" />
            </span>
          </component>
          <UButton
            v-if="item.mentions"
            icon="i-lucide-check"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`Dismiss mentions on ${item.title}`"
            class="max-sm:size-11"
            @click="emit('dismiss', item)"
          />
          <div v-if="takeable && (item.kind === 'chat' || item.kind === 'ticket')" class="shrink-0 pr-5 max-sm:pr-4">
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              icon="i-lucide-hand"
              label="Take"
              :aria-label="`Take ${item.title}`"
              :loading="taking === item.key"
              :disabled="!!taking"
              class="max-sm:min-h-11"
              @click="emit('take', item)"
            />
          </div>
        </li>
      </ul>
      <UButton
        v-if="!loading && !failed && hiddenOnPhones && !expanded"
        block
        color="neutral"
        variant="ghost"
        trailing-icon="i-lucide-chevron-down"
        :label="`Show all ${items.length}`"
        class="min-h-11 rounded-none border-t border-default sm:hidden"
        @click="expanded = true"
      />
    </div>
    <slot />
  </section>
</template>
