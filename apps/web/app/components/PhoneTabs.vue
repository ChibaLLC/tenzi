<script setup lang="ts">
defineProps<{ current: string; unread: number; menuOpen: boolean }>()
defineEmits<{ more: []; navigate: [path: string] }>()

const tabs = [
  { label: 'Home', to: '/', icon: 'i-lucide-house' },
  { label: 'Chats', to: '/conversations', icon: 'i-lucide-messages-square' },
  { label: 'Tickets', to: '/tickets', icon: 'i-lucide-life-buoy' },
  { label: 'My tasks', to: '/my-tasks', icon: 'i-lucide-circle-check-big' },
]

const more = useTemplateRef<HTMLButtonElement>('more')
function focusMore() {
  const button = more.value
  if (!button?.getClientRects().length) return false
  button.focus()
  return document.activeElement === button
}
defineExpose({ focusMore })
const tabClass =
  'flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-0.5 py-1.5 text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary hover:bg-elevated'
</script>

<template>
  <nav aria-label="Phone navigation" class="phone-tabs hidden shrink-0 border-t border-default bg-default px-1 py-1">
    <NuxtLink
      v-for="tab in tabs"
      :key="tab.to"
      :to="tab.to"
      :aria-current="current === tab.to ? 'page' : undefined"
      :aria-label="tab.to === '/conversations' && unread ? `Chats, ${unread} unread` : undefined"
      :class="[tabClass, current === tab.to ? 'bg-elevated font-semibold text-highlighted' : 'text-muted']"
      @click="$emit('navigate', tab.to)"
    >
      <UChip :show="tab.to === '/conversations' && unread > 0" color="neutral" size="xl" inset class="tabular-nums">
        <UIcon :name="tab.icon" class="size-5" aria-hidden="true" />
        <template #content
          ><span aria-hidden="true">{{ unread > 99 ? '99+' : unread }}</span></template
        >
      </UChip>
      {{ tab.label }}
    </NuxtLink>
    <button
      ref="more"
      type="button"
      :class="[tabClass, 'text-muted']"
      aria-haspopup="dialog"
      :aria-expanded="menuOpen"
      @click="$emit('more')"
    >
      <UIcon name="i-lucide-menu" class="size-5" aria-hidden="true" />
      More
    </button>
  </nav>
</template>
