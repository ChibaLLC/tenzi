<script setup lang="ts">
/** Published articles as links, with those inside them underneath. */
defineProps<{ nodes: ArticleNode<PublicArticleItem>[]; depth?: number }>()
</script>

<template>
  <ul :class="depth ? 'ml-4' : ''">
    <li v-for="node in nodes" :key="node.id">
      <NuxtLink
        :to="node.path"
        class="-mx-2 flex items-center rounded-md px-2 py-2 text-highlighted hover:bg-muted max-sm:min-h-11"
        :class="depth ? 'text-sm' : 'font-medium'"
      >
        {{ node.title }}
      </NuxtLink>
      <ArticleLinks v-if="node.children.length" :nodes="node.children" :depth="(depth ?? 0) + 1" />
    </li>
  </ul>
</template>
