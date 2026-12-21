import type { Theme } from 'vitepress'
import DefaultTheme from 'vitepress/theme'
import DocsHome from './DocsHome.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  enhanceApp: ({ app }) => app.component('DocsHome', DocsHome),
} satisfies Theme
