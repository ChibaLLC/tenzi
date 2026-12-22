<script setup lang="ts">
import { NuxtLink } from '#components'

/**
 * The front page for visitors who aren't signed in (and guests): ways to get help, the team's typical reply time,
 * the status of monitored services and the current public issues. Signed-in people get their dashboard instead.
 */
const { user } = useAccess()
const { data: overview, refresh: refreshOverview } = await usePublicOverview()
useLivePublicIssues(refreshOverview)
const { data: signup } = await useFetch<SignupInfo>('/api/auth/signup', { key: 'signup-info' })
const canRegister = computed(() => !!signup.value && (signup.value.firstAccount || signup.value.mode !== 'invite'))
const { data: services } = await useFetch<{ services: PublicServiceDTO[] }>('/api/public/services', { default: () => ({ services: [] }) })

const ways = [
  { title: 'Report an issue', text: 'Describe what went wrong and attach screenshots. No account needed.', icon: 'i-lucide-square-pen', to: '/tickets/new' },
  { title: 'Start a chat', text: 'Ask a quick question. Anyone on the team can pick it up.', icon: 'i-lucide-messages-square', action: 'chat' as const },
  { title: 'Status and known issues', text: 'See what’s being worked on before you report it again.', icon: 'i-lucide-activity', to: '/issues' },
]

useSeoMeta({
  title: 'Help',
  description: 'Report an issue, chat with the team, or check the status of known issues.',
})
</script>

<template>
  <div>
    <header class="light bg-ticket text-ink">
      <div class="mx-auto w-full max-w-5xl px-4 pt-14 pb-12 sm:px-6 sm:pt-20 sm:pb-16">
        <h1 class="text-[clamp(2.75rem,9vw,6rem)] leading-[0.94] font-black tracking-[-0.05em]">How can we help?</h1>
        <p class="mt-5 text-lg text-ink/80">{{ overview.reply.text ?? 'The team replies here as soon as they can' }}.</p>
        <section class="mt-10 grid gap-3 sm:grid-cols-3" aria-label="Ways to get help">
          <component
            :is="way.to ? NuxtLink : 'button'"
            v-for="way in ways"
            :key="way.title"
            :to="way.to"
            :type="way.to ? undefined : 'button'"
            draggable="false"
            class="rounded-xl bg-white p-5 text-left transition-colors hover:bg-ink hover:text-white focus-visible:outline-2 focus-visible:outline-ink"
            @click="way.action === 'chat' && openSupportChat()"
          >
            <span class="flex items-center gap-2 text-lg leading-tight font-bold tracking-[-0.02em]">
              <UIcon :name="way.icon" class="size-5 shrink-0" />
              {{ way.title }}
            </span>
            <span class="mt-2 block text-sm opacity-75">{{ way.text }}</span>
          </component>
        </section>
      </div>
    </header>

    <div class="mx-auto w-full max-w-5xl px-4 pt-10 pb-16 sm:px-6">
      <HomeGuestTickets v-if="user?.isGuest" :key="user.id" />

      <!-- Status -->
      <div class="space-y-8">
        <HomeHelpCentre />
        <section class="space-y-3" aria-labelledby="status-heading">
          <div class="flex items-baseline justify-between gap-3">
            <h2 id="status-heading" class="title-section">Current status</h2>
            <NuxtLink to="/issues" class="inline-flex items-center gap-1 text-sm text-muted hover:text-highlighted">
              All issues <UIcon name="i-lucide-arrow-right" class="size-3.5" />
            </NuxtLink>
          </div>
          <PublicStatusBanner :status="overview.status" :services="services.services" />
          <ul v-if="overview.status.latest.length" class="overflow-hidden rounded-[10px] border border-default bg-default">
            <li v-for="(issue, i) in overview.status.latest" :key="issue.reference" :class="i ? 'border-t border-default' : ''">
              <NuxtLink draggable="false" :to="`/issues/${issue.reference}`" class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted">
                <UIcon :name="statusMeta[issue.status].icon" class="size-4 shrink-0 text-dimmed" />
                <span class="min-w-0 flex-1 truncate text-sm font-medium text-highlighted">{{ issue.title }}</span>
                <span class="hidden text-xs text-dimmed sm:inline"><NuxtTime :datetime="issue.updatedAt" relative /></span>
                <TicketStatusBadge :status="issue.status" size="sm" />
              </NuxtLink>
            </li>
          </ul>
        </section>

        <PublicServices :services="services.services" />
      </div>

      <section class="mt-16 flex flex-col items-center gap-3 rounded-[10px] border border-dashed border-default px-6 py-8 text-center">
        <p class="text-sm text-muted">Have an account? Sign in to follow your tickets and get replies by email.</p>
        <div class="flex gap-2">
          <UButton to="/auth/login" color="neutral" variant="outline" label="Sign in" />
          <UButton v-if="canRegister" to="/auth/register" color="neutral" variant="ghost" label="Create an account" />
        </div>
      </section>
    </div>
  </div>
</template>
