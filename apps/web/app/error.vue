<script setup lang="ts">
import type { NuxtError } from '#app'

/** Whole-page errors: a wrong link, a page you can't open, or a crash. The same yellow as sign-in and the help page. */
const props = defineProps<{ error: NuxtError }>()

const status = computed(() => props.error.statusCode ?? 500)
const copy = computed(() => {
  if (status.value === 404) return { title: 'Nothing here.', text: 'The link is wrong, or the page was removed.' }
  if (status.value === 401 || status.value === 403)
    return { title: 'Not this door.', text: 'Your account can’t open this page.' }
  return { title: 'That broke.', text: 'It’s on our side. Try again in a moment.' }
})
useSeoMeta({ title: () => copy.value.title.replace('.', '') })
</script>

<template>
  <UApp>
    <main class="light flex min-h-dvh flex-col justify-end gap-8 bg-ticket p-6 text-ink sm:p-12">
      <p class="text-lg font-bold tabular-nums">{{ status }}</p>
      <div>
        <h1 class="text-[clamp(3rem,12vw,9rem)] leading-[0.92] font-black tracking-[-0.05em] text-balance">
          {{ copy.title }}
        </h1>
        <p class="mt-5 text-lg">{{ copy.text }}</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <UButton size="xl" color="neutral" label="Back to Home" @click="clearError({ redirect: '/' })" />
        <UButton
          v-if="status >= 500"
          size="xl"
          color="neutral"
          variant="ghost"
          label="Try again"
          class="text-ink"
          @click="reloadNuxtApp()"
        />
      </div>
    </main>
  </UApp>
</template>
