<script setup lang="ts">
/** The help centre's frame: inside the app for people with an account, a plain page for everyone else. */
const { registered } = useAccess()
</script>

<template>
  <UDashboardPanel v-if="registered" id="help">
    <template #header>
      <AppNavbar title="Help centre" />
    </template>
    <template #body>
      <div class="mx-auto w-full max-w-3xl"><slot /></div>
    </template>
  </UDashboardPanel>
  <div v-else class="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14"><slot /></div>
</template>
