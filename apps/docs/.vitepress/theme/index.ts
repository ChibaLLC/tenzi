import type { Theme } from 'vitepress'
import DefaultTheme from 'vitepress/theme'
import { h } from 'vue'
import CopyForAi from './CopyForAi.vue'
import DocsHome from './DocsHome.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, { 'doc-before': () => h('div', { class: 'copy-for-ai' }, h(CopyForAi)) }),
  enhanceApp: ({ app }) => app.component('DocsHome', DocsHome),
} satisfies Theme
