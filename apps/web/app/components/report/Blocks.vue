<script setup lang="ts">
/**
 * An answer as an interface: the views AI chose, with the numbers Tenzi counted. A view's code is only loaded when an
 * answer first uses it, so there can be many without the app getting heavier. `LazyReportView…` is Nuxt's way to do that.
 */
import {
  LazyReportViewBars,
  LazyReportViewLine,
  LazyReportViewNumber,
  LazyReportViewTable,
  LazyReportViewTickets,
} from '#components'

const props = defineProps<{ blocks: ReportBlock[] }>()
const VIEWS: Record<ReportView, Component> = {
  number: LazyReportViewNumber,
  bars: LazyReportViewBars,
  line: LazyReportViewLine,
  table: LazyReportViewTable,
  tickets: LazyReportViewTickets,
}
/** Days that are the same for every part are said once, above them. What's open now has no days. */
const shared = computed(() => {
  const dated = props.blocks.map((b) => b.answer).filter((a) => a.measure !== 'open')
  const [first] = dated
  return props.blocks.length > 1 && first && dated.every((a) => a.from === first.from && a.to === first.to)
    ? first
    : null
})
provide(reportFrame, {
  dates: computed(() => !shared.value),
  // With more parts this is an overview: the tickets behind each would drown it.
  examples: computed(() => props.blocks.length <= 2),
})
/** Numbers that follow each other share a line; everything else gets its own. */
const wide = (i: number) => {
  if (props.blocks[i]!.view !== 'number') return true
  let start = i
  while (start > 0 && props.blocks[start - 1]!.view === 'number') start--
  return (i - start) % 2 === 0 && props.blocks[i + 1]?.view !== 'number'
}
</script>

<template>
  <div class="grid items-start gap-3 sm:grid-cols-2">
    <p v-if="shared" class="text-sm text-muted sm:col-span-2">{{ reportDays(shared) }}</p>
    <component
      :is="VIEWS[b.view]"
      v-for="(b, i) in blocks"
      :key="i"
      :answer="b.answer"
      :class="wide(i) && 'sm:col-span-2'"
    />
  </div>
</template>
