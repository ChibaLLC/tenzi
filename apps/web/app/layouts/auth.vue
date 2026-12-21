<template>
  <div class="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-muted px-4 py-12">
    <div class="w-full max-w-[22rem]">
      <NuxtLink to="/" class="mb-8 flex items-center justify-center">
        <BrandMark size="lg" />
      </NuxtLink>
      <div class="rounded-xl border border-default bg-default p-6 shadow-float sm:p-7">
        <slot />
      </div>
    </div>
    <ChatWidget />
  </div>
</template>
