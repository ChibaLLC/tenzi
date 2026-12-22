<script setup lang="ts">
/** Sign-in, sign-up and passwords: a flat colour with one line to say hello, beside the form. Phones get a band of it. */
const brandHref = useBrandHref()
const route = useRoute()
const { site } = useSite()
const line = computed(() => {
  if (route.path.startsWith('/auth/register')) return 'Hello there.'
  if (route.path.startsWith('/auth/forgot')) return 'Happens to all of us.'
  if (route.path.startsWith('/auth/reset')) return 'Fresh start.'
  if (route.path.startsWith('/auth/confirm-email')) return 'Nearly there.'
  if (route.path.startsWith('/auth/two-factor')) return 'One more lock.'
  return 'Good to see you.'
})
</script>

<template>
  <div class="grid min-h-dvh bg-default max-lg:grid-rows-[auto_1fr] lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
    <div class="light flex flex-col justify-between gap-8 bg-ticket p-6 text-ink sm:p-8 lg:p-12">
      <a v-if="brandHref" :href="brandHref" class="w-fit" :aria-label="site.name"><AuthBrand /></a>
      <NuxtLink v-else to="/" class="w-fit" :aria-label="site.name"><AuthBrand /></NuxtLink>
      <p class="max-w-[9ch] text-[clamp(2.25rem,8vw,7.5rem)] leading-[0.92] font-black tracking-[-0.05em] text-balance max-lg:max-w-none">{{ line }}</p>
    </div>
    <main class="flex items-start justify-center px-5 py-10 sm:px-8 lg:items-center">
      <div class="w-full max-w-[23rem]"><slot /></div>
    </main>
    <ChatWidget />
  </div>
</template>
