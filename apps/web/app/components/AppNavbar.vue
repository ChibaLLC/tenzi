<script setup lang="ts">
import { useOnline } from '@vueuse/core'

/**
 * Each page's top bar: title, the page's own actions (#right), then direct messages (the team) or the support chat
 * (everyone else) and notifications. Lost live updates are announced in the top bar.
 */
defineProps<{ title: string }>()

const { unread } = useNotifications()
const open = useState('notifications-open', () => false)
const { status } = useRealtime()
const count = computed(() => unread.value)
const phoneTabs = inject(phoneTabsKey, ref(false))
const online = useOnline()

// Nothing while connected or still starting up (idle, first connection): only a lost connection is worth a mark.
const trouble = computed(() => {
  if (!online.value) return 'Offline. Check your connection.'
  if (status.value === 'reconnecting') return 'Reconnecting live updates…'
  if (status.value === 'closed') return 'Live updates off. Refresh to see changes.'
  return null
})
</script>

<template>
  <UDashboardNavbar :title="title" :toggle="{ class: 'phone-header-menu max-lg:size-11 max-lg:justify-center' }" :ui="{ root: 'max-sm:px-2', right: 'max-sm:gap-0.5' }">
    <template #leading>
      <UDashboardSidebarCollapse />
    </template>
    <template v-if="$slots.title" #title>
      <slot name="title" />
    </template>
    <template #right>
      <IntegrationsBackLink class="hidden sm:flex" />
      <UDashboardSearchButton v-if="phoneTabs" collapsed :kbds="[]" class="phone-search size-11 justify-center sm:hidden" />
      <div v-if="$slots.right" class="phone-header-actions contents"><slot name="right" /></div>
      <ClientOnly>
        <ChatWidget variant="inline" />
      </ClientOnly>
      <UTooltip text="Notifications" :kbds="['g', 'n']">
        <UButton color="neutral" variant="ghost" square :aria-label="count ? `Notifications, ${count} unread` : 'Notifications'" class="max-sm:size-11 max-sm:justify-center" @click="open = true">
          <!-- Neutral: red is kept for urgent operational states (a service down, a page). -->
          <UChip :show="count > 0" :text="count > 99 ? '99+' : count" color="neutral" :ui="{ base: 'h-4 min-w-4 px-1 text-[10px] leading-none font-semibold' }" class="tabular-nums">
            <UIcon name="i-lucide-bell" class="size-5 shrink-0" />
          </UChip>
        </UButton>
      </UTooltip>
    </template>
  </UDashboardNavbar>
  <div role="status" class="shrink-0">
    <p v-if="trouble" class="flex items-center gap-2 border-b border-default bg-muted px-3 py-1.5 text-xs text-muted sm:px-6">
      <UIcon name="i-lucide-wifi-off" class="size-4 shrink-0" aria-hidden="true" />
      {{ trouble }}
    </p>
  </div>
</template>
