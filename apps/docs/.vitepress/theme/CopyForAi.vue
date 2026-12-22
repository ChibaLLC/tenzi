<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { onUnmounted, ref } from 'vue'
import brief from '../../public/for-ai.md?raw'

/** Copies what an AI assistant needs to help with Tenzi, and which page the reader is on. */
const { page } = useData()
const state = ref<'idle' | 'copied' | 'failed'>('idle')
let timer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(timer))

async function copy() {
  const path = page.value.relativePath
  const here =
    path === 'index.md' ? '' : `\n## Where they are now\n\nReading ${new URL(withBase(`/${path}`), location.origin)}\n`
  try {
    await navigator.clipboard.writeText(brief + here)
    state.value = 'copied'
  } catch {
    state.value = 'failed'
  }
  clearTimeout(timer)
  timer = setTimeout(() => (state.value = 'idle'), 4000)
}
</script>

<template>
  <span class="copy">
    <button type="button" @click="copy">Copy for AI</button>
    <span role="status">
      <template v-if="state === 'copied'">Copied. Paste it to your assistant.</template>
      <template v-else-if="state === 'failed'">
        Your browser said no. <a :href="withBase('/for-ai.md')" target="_blank">Open the text</a> instead.
      </template>
    </span>
  </span>
</template>

<style scoped>
.copy {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
  font-size: 0.875rem;
}
button {
  border: 1.5px solid currentColor;
  border-radius: 0.5rem;
  padding: 0.4375rem 0.875rem;
  font-weight: 700;
}
button:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}
a {
  font-weight: 600;
  text-decoration: underline;
}
</style>
