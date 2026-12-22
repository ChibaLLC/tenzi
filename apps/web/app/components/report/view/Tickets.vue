<script setup lang="ts">
defineProps<{ answer: ReportAnswer }>()
</script>

<template>
  <ReportFrame :answer="answer" open />
</template>
