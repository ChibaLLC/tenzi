<script setup lang="ts">
/** Published articles as links, with those inside them underneath. */
defineProps<{ nodes: ArticleNode<PublicArticleItem>[]; depth?: number }>()
</script>

<template>
  <ul :class="depth ? 'px-5 pb-3' : 'divide-y divide-default panel'">
    <li v-for="node in nodes" :key="node.id">
      <NuxtLink
        :to="node.path"
        class="flex items-center transition-colors max-sm:min-h-11"
        :class="depth ? 'py-1.5 text-[15px] text-muted hover:text-highlighted' : 'px-5 py-4 text-[17px] leading-snug font-bold tracking-[-0.02em] text-highlighted hover:bg-elevated/50'"
      >
        {{ node.title }}
      </NuxtLink>
      <ArticleLinks v-if="node.children.length" :nodes="node.children" :depth="(depth ?? 0) + 1" />
    </li>
  </ul>
</template>
