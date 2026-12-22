<script setup lang="ts">
/** Asking about the numbers moved to the assistant, which can do more (Tenzi 2.9). */
definePageMeta({ middleware: ['auth', 'internal', () => navigateTo('/ai', { replace: true })] })
</script>

<template><div /></template>
