<!-- Tenzi's own mark, a T on a ticket: the default until a workspace adds its logo. Same drawing as apps/native/icons/icon.svg. -->
<script setup lang="ts">
/** `ink`: ink on yellow, for yellow backgrounds. */
defineProps<{ ink?: boolean }>()
</script>

<template>
  <svg viewBox="0 0 32 32" aria-hidden="true">
    <path
      :fill="ink ? '#14151a' : '#ffdf3d'"
      d="M6 2h20a4 4 0 0 1 4 4v6.2a3.8 3.8 0 0 0 0 7.6V26a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4v-6.2a3.8 3.8 0 0 0 0-7.6V6a4 4 0 0 1 4-4Z"
    />
    <path :fill="ink ? '#ffdf3d' : '#14151a'" d="M8.5 7.5h15v4.8h-5V25h-5V12.3h-5Z" />
  </svg>
</template>
