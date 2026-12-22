<script setup lang="ts">
import DefaultA from '@nuxt/ui/components/prose/A.vue'

// ProseA: a link in a text. A stored file (`/files/12/guide.pdf`) isn't a page of the app: it opens in a tab of its own, as a
// plain link, rather than going through the router, which would show "Page not found".
const props = defineProps<{ href?: string; target?: '_blank' | '_parent' | '_self' | '_top' | null }>()
const { baseURL } = useRuntimeConfig().app
const file = computed(() => isFileLink(props.href, baseURL))
</script>

<template>
  <DefaultA v-if="file" :href="props.href" target="_blank" external><slot /></DefaultA>
  <DefaultA v-else v-bind="props"><slot /></DefaultA>
</template>
