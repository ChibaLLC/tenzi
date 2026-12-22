<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { useSidebar, VPImage } from 'vitepress/theme'
import { computed } from 'vue'

/** In place of VitePress's own (`vite.resolve.alias` in config.mts): from the docs' home the logo leads on to the site. */
const { site, theme, page } = useData()
const { hasSidebar } = useSidebar()
const link = computed(() => (page.value.relativePath === 'index.md' ? 'https://tenzi.app' : withBase('/')))
</script>

<template>
  <div class="VPNavBarTitle" :class="{ 'has-sidebar': hasSidebar }">
    <a class="title" :href="link">
      <VPImage v-if="theme.logo" class="logo" :image="theme.logo" />
      <span>{{ theme.siteTitle || site.title }}</span>
    </a>
  </div>
</template>

<style scoped>
.title {
  display: flex;
  align-items: center;
  width: 100%;
  height: var(--vp-nav-height);
  border-bottom: 1px solid transparent;
  font-size: 16px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}
@media (min-width: 960px) {
  .title {
    flex-shrink: 0;
  }
  .has-sidebar .title {
    border-bottom-color: var(--vp-c-divider);
  }
}
:deep(.logo) {
  height: var(--vp-nav-logo-height);
  margin-right: 8px;
}
</style>
