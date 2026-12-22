<script setup lang="ts">
/** Reports: how support is going (shared/utils/reports.ts counts everything). See docs/use/reports.md. */
definePageMeta({ middleware: ['auth', 'internal'] })
useSeoMeta({ title: 'Reports' })

const route = useRoute()
const RANGES = REPORT_DAYS.map((days) => ({ label: `Last ${days} days`, value: days as number }))
const days = computed({
  get: () => REPORT_DAYS.find((d) => String(d) === route.query.days) ?? 30,
  set: (value: number) =>
    navigateTo({ query: { ...route.query, days: value === 30 ? undefined : value } }, { replace: true }),
})
// Days start and end where the reader is, which only the browser knows.
const timeZone = import.meta.client ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC'
const {
  data: report,
  status,
  error,
  refresh,
} = useFetch('/api/reports', { key: 'report', query: { days, timeZone }, server: false, lazy: true })
const { data: ai } = useAiStatus()

const quiet = computed(() => {
  const r = report.value
  return !!r && !r.opened.now && !r.resolved.now && !r.open.total && !r.chats.started.now
})
const n = (count: number | null) => (count ?? 0).toLocaleString()
const headline = computed(() => {
  const r = report.value
  if (!r) return ''
  if (!r.opened.now && !r.resolved.now) return 'A quiet spell'
  return `${n(r.opened.now)} ${r.opened.now === 1 ? 'ticket' : 'tickets'} in, ${n(r.resolved.now)} resolved`
})
const day = (d: string) => formatCalendarDay(d, { day: 'numeric', month: 'long' })
</script>

<template>
  <UDashboardPanel id="reports">
    <template #header>
      <AppNavbar title="Reports">
        <template #right>
          <UButton
            v-if="ai.insights || ai.assistant"
            to="/ai"
            icon="i-lucide-sparkles"
            label="Ask a question"
            color="neutral"
            variant="outline"
            aria-label="Ask a question"
            :ui="{ label: 'hidden md:inline' }"
            class="max-sm:size-11 max-sm:justify-center"
          />
          <USelect v-model="days" :items="RANGES" aria-label="Period" class="w-36 max-sm:min-h-11" />
        </template>
      </AppNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-5xl space-y-6" :aria-busy="status === 'pending'">
        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Couldn’t load the report"
          description="Check your connection, then try again."
          :actions="[{ label: 'Try again', color: 'neutral', variant: 'outline', onClick: () => refresh() }]"
        />
        <template v-else-if="!report">
          <USkeleton class="h-9 w-72 max-w-full" />
          <USkeleton class="h-28 w-full" />
          <USkeleton class="h-64 w-full" />
        </template>
        <UEmpty
          v-else-if="quiet"
          icon="i-lucide-chart-column"
          title="Nothing to count yet"
          description="Once people open tickets or start chats, their numbers show up here."
          :actions="[{ label: 'New ticket', to: '/tickets/new' }]"
        />
        <div v-else class="space-y-6 transition-opacity" :class="status === 'pending' && 'opacity-60'">
          <div>
            <h1 class="title-page">{{ headline }}</h1>
            <p class="mt-2 text-[15px] text-muted">
              {{ day(report.from) }} to {{ day(report.to) }}, next to the {{ report.days }} days before.
            </p>
          </div>
          <UAlert
            v-if="report.partial"
            color="warning"
            variant="subtle"
            icon="i-lucide-info"
            title="This is a lot of tickets"
            description="The oldest ones in these days are left out. Choose a shorter period to count them all."
          />

          <dl class="panel grid grid-cols-2 gap-px bg-(--ui-border)! lg:grid-cols-4">
            <ReportStat label="Tickets opened" :value="report.opened.now" :before="report.opened.before" unit="count" />
            <ReportStat
              label="Typical first reply"
              :value="report.firstReply.now"
              :before="report.firstReply.before"
              unit="minutes"
            />
            <ReportStat
              label="Typical time to resolve"
              :value="report.resolution.now"
              :before="report.resolution.before"
              unit="minutes"
            />
            <ReportStat
              v-if="report.sla"
              label="SLA targets met"
              :value="Math.round((report.sla.met / report.sla.total) * 100)"
              unit="percent"
              :note="`${report.sla.met} of ${report.sla.total}`"
            />
            <ReportStat
              v-else
              label="Open now"
              :value="report.open.total"
              unit="count"
              :note="report.open.unassigned ? `${report.open.unassigned} unassigned` : 'All assigned'"
            />
          </dl>

          <ReportInsights v-if="ai.insights" :days="report.days" :time-zone="timeZone" />
          <ReportTrend :report="report" />
          <div class="grid items-start gap-6 lg:grid-cols-2">
            <ReportLabels :report="report" />
            <ReportBusy :report="report" />
          </div>
          <ReportPeople :report="report" />

          <section
            v-if="report.chats.started.now || report.chats.started.before"
            aria-labelledby="chats-heading"
            class="space-y-3"
          >
            <h2 id="chats-heading" class="title-group">Support chats</h2>
            <dl class="panel grid grid-cols-2 gap-px bg-(--ui-border)!">
              <ReportStat
                label="Chats started"
                :value="report.chats.started.now"
                :before="report.chats.started.before"
                unit="count"
              />
              <ReportStat
                label="Typical first reply"
                :value="report.chats.firstReply.now"
                :before="report.chats.firstReply.before"
                unit="minutes"
              />
            </dl>
          </section>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
