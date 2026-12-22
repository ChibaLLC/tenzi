<script setup lang="ts">
defineProps<{ answer: ReportAnswer }>()
</script>

<template>
  <ReportFrame :answer="answer">
    <p class="flex items-baseline gap-2 px-4 py-3">
      <span class="text-[1.75rem] leading-[1.1] font-extrabold tracking-[-0.035em] text-highlighted">{{
        reportValue(answer.total, answer.unit)
      }}</span>
      <span v-if="answer.unit !== 'count'" class="text-xs text-muted">from {{ answer.sample }}</span>
    </p>
  </ReportFrame>
</template>
