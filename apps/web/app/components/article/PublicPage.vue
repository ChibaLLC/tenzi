<script setup lang="ts">
/**
 * The help centre's frame: inside the app for people with an account, a plain page for everyone else. What goes in
 * #hero opens the page; visitors see it on yellow, as on the public help page.
 */
const { registered } = useAccess()
</script>

<template>
  <UDashboardPanel v-if="registered" id="help">
    <template #header>
      <AppNavbar title="Help centre" />
    </template>
    <template #body>
      <div class="mx-auto w-full max-w-3xl">
        <div v-if="$slots.hero" class="mb-8"><slot name="hero" heading="title-page" /></div>
        <slot />
      </div>
    </template>
  </UDashboardPanel>
  <div v-else>
    <header v-if="$slots.hero" class="light bg-ticket text-ink">
      <div class="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
        <slot name="hero" heading="text-[clamp(2.75rem,8vw,4.75rem)] leading-[0.94] font-black tracking-[-0.05em]" />
      </div>
    </header>
    <div class="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-14"><slot /></div>
  </div>
</template>
