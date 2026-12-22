<!-- The workspace's logo and name on the sign-in pages' yellow. Tenzi's own mark is ink there. -->
<script setup lang="ts">
const { site } = useSite()
</script>

<template>
  <span class="flex items-center gap-2.5">
    <span v-if="site.logoUrl" class="rounded-lg bg-white p-1.5"
      ><img :src="site.logoUrl" alt="" class="h-8 max-w-40 object-contain"
    /></span>
    <TenziMark v-else ink class="size-9" />
    <span class="text-xl font-extrabold tracking-[-0.03em]">{{ site.name }}</span>
  </span>
</template>
