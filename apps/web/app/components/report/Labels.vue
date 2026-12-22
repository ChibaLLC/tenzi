<script setup lang="ts">
const props = defineProps<{ report: ReportDTO }>()
const most = computed(() => Math.max(1, ...props.report.labels.map((l) => l.now)))
</script>

<template>
  <section class="panel" aria-labelledby="labels-heading">
    <h2 id="labels-heading" class="title-group border-b border-default px-4 py-3">What tickets are about</h2>
    <ul v-if="report.labels.length" class="space-y-3 px-4 py-4">
      <li v-for="l in report.labels" :key="l.name" class="text-sm">
        <div class="flex items-baseline justify-between gap-3">
          <span class="truncate text-default">{{ l.name }}</span>
          <span class="shrink-0 text-xs text-muted tabular-nums"
            ><span class="text-sm font-medium text-highlighted">{{ l.now }}</span> · {{ l.before }} before</span
          >
        </div>
        <div class="mt-1.5 h-1.5 rounded-full bg-elevated">
          <div class="h-full rounded-full bg-primary" :style="{ width: `${(l.now / most) * 100}%` }" />
        </div>
      </li>
    </ul>
    <p v-else class="px-4 py-6 text-sm text-muted">
      No labels on these tickets. Add some to see what people ask about.
    </p>
  </section>
</template>
