<script setup lang="ts">
/** What every answer has around it: what was counted, over which days, and the tickets or chats behind it. */
const props = withDefaults(defineProps<{ answer: ReportAnswer; open?: boolean }>(), { open: false })
const show = inject(reportFrame, null)
const linkTo = (e: ReportAnswer['examples'][number]) =>
  e.about === 'chats' ? { path: '/conversations', query: { c: e.id } } : `/tickets/${e.id}`
/** The list is the answer itself: shown right away, without a summary to select. */
const listed = computed(() => props.open && props.answer.examples.length > 0)
</script>

<template>
  <figure class="panel min-w-0 text-sm">
    <figcaption class="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-default px-4 py-2.5">
      <span class="font-medium text-highlighted">{{ answer.title }}</span>
      <span v-if="answer.measure !== 'open' && (show?.dates.value ?? true)" class="text-xs text-muted">{{
        reportDays(answer)
      }}</span>
    </figcaption>
    <p v-if="!answer.sample" class="px-4 py-4 text-muted">Nothing matches.</p>
    <template v-else>
      <slot />
      <component
        :is="listed ? 'div' : 'details'"
        v-if="answer.examples.length && (listed || (show?.examples.value ?? true))"
        :class="!listed && 'border-t border-default'"
      >
        <summary
          v-if="!listed"
          class="cursor-pointer px-4 py-2.5 text-muted hover:text-default focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-sm:py-3.5"
        >
          Look at some of them
        </summary>
        <ul class="divide-y divide-default" :class="!listed && 'border-t border-default'">
          <li v-for="e in answer.examples" :key="e.id">
            <NuxtLink
              :to="linkTo(e)"
              class="flex items-baseline justify-between gap-3 px-4 py-2 hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-sm:py-3"
            >
              <span class="truncate text-default">{{ e.title }}</span>
              <span v-if="e.value !== null" class="shrink-0 text-xs text-muted tabular-nums">{{
                spokenMinutes(e.value)
              }}</span>
            </NuxtLink>
          </li>
        </ul>
        <p
          v-if="listed && answer.sample > answer.examples.length"
          class="border-t border-default px-4 py-2.5 text-muted"
        >
          {{ answer.examples.length }} of {{ answer.sample }}
        </p>
      </component>
    </template>
  </figure>
</template>
