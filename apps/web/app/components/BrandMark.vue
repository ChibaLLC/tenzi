<script setup lang="ts">
/** The organisation's logo (or the default mark) and name, from Settings → Branding. */
withDefaults(defineProps<{ size?: 'md' | 'lg'; hideName?: boolean; ink?: boolean }>(), { size: 'md', hideName: false })
const { site } = useSite()
</script>

<template>
  <span class="flex min-w-0 items-center gap-2">
    <img v-if="site.logoUrl" :src="site.logoUrl" alt="" class="shrink-0 object-contain in-[.dark]:rounded-md in-[.dark]:bg-white in-[.dark]:p-1" :class="size === 'lg' ? 'h-9 max-w-40' : 'h-7 max-w-32'" />
    <TenziMark v-else :ink="ink" class="shrink-0" :class="size === 'lg' ? 'size-9' : 'size-7'" />
    <span v-if="!hideName" class="truncate font-semibold tracking-[-0.02em] text-highlighted" :class="size === 'lg' ? 'text-xl' : 'text-[15px]'">{{ site.name }}</span>
  </span>
</template>
