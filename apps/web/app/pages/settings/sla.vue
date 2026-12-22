<script setup lang="ts">
/** Settings → SLA timers: targets by urgency, and when the team works (rfcs/0009-sla-timers.md). */
definePageMeta({ middleware: ['auth', 'admin'] })
useSeoMeta({ title: 'SLA timers' })

const toast = useToast()
const { data, error, refresh } = await useFetch<SlaSettings>('/api/settings/sla')
const copy = (value: SlaSettings): SlaSettings => JSON.parse(JSON.stringify(value))
const state = ref(copy(data.value ?? SLA_DEFAULTS))
watch(data, (value) => value && (state.value = copy(value)))
const changed = computed(() => !!data.value && JSON.stringify(state.value) !== JSON.stringify(data.value))

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const NONE = 0
const CHOICES = [15, 30, 60, 120, 240, 480, 720, 960, 1440, 2400, 4800, 7200]
const length = (minutes: number) => {
  if (minutes < 60) return `${minutes} minutes`
  const hours = Math.round((minutes / 60) * 100) / 100
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
}
/** The usual lengths, and the one that is set. */
const lengths = (current: number | null) => [
  { value: NONE, label: 'No target' },
  ...[...new Set([...CHOICES, ...(current ? [current] : [])])]
    .sort((a, b) => a - b)
    .map((minutes) => ({ value: minutes, label: length(minutes) })),
]

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const halfHours = Array.from({ length: 49 }, (_, i) => i * 30)
const starts = (day: SlaHours) =>
  [...new Set([...halfHours, day.from])]
    .filter((m) => m < day.to)
    .sort((a, b) => a - b)
    .map((m) => ({ value: m, label: clock(m) }))
const ends = (day: SlaHours) =>
  [...new Set([...halfHours, day.to])]
    .filter((m) => m > day.from)
    .sort((a, b) => a - b)
    .map((m) => ({ value: m, label: clock(m) }))
function setWorking(index: number, works: boolean) {
  const other = state.value.hours.find(Boolean) ?? { from: 540, to: 1020 }
  state.value.hours[index] = works ? { ...other } : null
}
const noDays = computed(() => !state.value.hours.some(Boolean))

const timeZones = Intl.supportedValuesOf('timeZone')
if (!timeZones.includes('UTC')) timeZones.unshift('UTC')
const browserZone = ref<string | null>(null)
onMounted(() => {
  browserZone.value = Intl.DateTimeFormat().resolvedOptions().timeZone
})

const saving = ref(false)
async function save() {
  saving.value = true
  try {
    data.value = await $fetch<SlaSettings>('/api/settings/sla', { method: 'PUT', body: state.value })
    toast.add({ title: 'SLA timers saved', color: 'success' })
  } catch (e) {
    toast.add({ title: errorMessage(e, 'Couldn’t save the SLA timers'), color: 'error' })
  } finally {
    saving.value = false
  }
}
const touch = 'max-sm:min-h-11'
</script>

<template>
  <div class="space-y-8">
    <div>
      <h1 class="text-lg font-semibold text-highlighted">SLA timers</h1>
      <p class="text-sm text-muted">
        How soon customers should get an answer. Your team is warned before a target is missed. Customers never see it.
      </p>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      title="Couldn’t load the settings"
      :actions="[{ label: 'Try again', onClick: () => void refresh(), class: touch }]"
    />
    <template v-else>
      <div class="flex items-center justify-between gap-4 rounded-[10px] border border-default px-4 py-3">
        <div>
          <p class="text-sm font-medium text-highlighted">Use SLA timers</p>
          <p class="text-sm text-muted">For tickets from people outside the team, opened from now on.</p>
        </div>
        <USwitch v-model="state.enabled" aria-label="Use SLA timers" />
      </div>

      <template v-if="state.enabled">
        <section class="space-y-3" aria-labelledby="targets">
          <h2 id="targets" class="text-sm font-semibold text-highlighted">Targets</h2>
          <div class="divide-y divide-default rounded-[10px] border border-default">
            <fieldset
              v-for="urgency in TICKET_URGENCIES"
              :key="urgency"
              class="grid items-end gap-3 px-4 py-3 sm:grid-cols-[6rem_1fr_1fr_auto]"
            >
              <legend class="sr-only">{{ urgencyMeta[urgency].label }}</legend>
              <p class="text-sm font-medium text-highlighted sm:pb-1.5" aria-hidden="true">
                {{ urgencyMeta[urgency].label }}
              </p>
              <UFormField label="First reply">
                <USelect
                  :model-value="state.targets[urgency].firstReply ?? NONE"
                  :items="lengths(state.targets[urgency].firstReply)"
                  class="w-full"
                  :class="touch"
                  @update:model-value="(v) => (state.targets[urgency].firstReply = v || null)"
                />
              </UFormField>
              <UFormField label="Resolution">
                <USelect
                  :model-value="state.targets[urgency].resolution ?? NONE"
                  :items="lengths(state.targets[urgency].resolution)"
                  class="w-full"
                  :class="touch"
                  @update:model-value="(v) => (state.targets[urgency].resolution = v || null)"
                />
              </UFormField>
              <UCheckbox
                v-model="state.targets[urgency].aroundTheClock"
                label="Day and night"
                class="pb-1.5 max-sm:py-3"
              />
            </fieldset>
          </div>
          <p class="text-sm text-muted">
            Only business hours count, unless you choose <strong class="font-medium">Day and night</strong>. The
            resolution timer waits while a ticket is Pending.
          </p>
        </section>

        <section class="space-y-3" aria-labelledby="hours">
          <h2 id="hours" class="text-sm font-semibold text-highlighted">Business hours</h2>
          <UFormField label="Time zone">
            <USelectMenu
              v-model="state.timeZone"
              :items="timeZones"
              class="w-full sm:w-80"
              :class="touch"
              :search-input="{ placeholder: 'Search time zones' }"
            />
          </UFormField>
          <p v-if="browserZone && browserZone !== state.timeZone" class="text-sm text-muted">
            You’re in {{ browserZone }}.
            <UButton
              variant="link"
              :label="`Use ${browserZone}`"
              class="p-0"
              :class="touch"
              @click="state.timeZone = browserZone!"
            />
          </p>
          <ul class="divide-y divide-default rounded-[10px] border border-default">
            <li
              v-for="(name, i) in DAYS"
              :key="name"
              class="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2"
            >
              <USwitch
                :model-value="!!state.hours[i]"
                :label="name"
                class="w-36"
                @update:model-value="(v) => setWorking(i, v)"
              />
              <span v-if="state.hours[i]" class="flex items-center gap-2 text-sm text-muted">
                <USelect
                  v-model="state.hours[i]!.from"
                  :items="starts(state.hours[i]!)"
                  size="sm"
                  class="w-24"
                  :class="touch"
                  :aria-label="`${name} from`"
                />
                to
                <USelect
                  v-model="state.hours[i]!.to"
                  :items="ends(state.hours[i]!)"
                  size="sm"
                  class="w-24"
                  :class="touch"
                  :aria-label="`${name} to`"
                />
              </span>
              <span v-else class="text-sm text-dimmed">Day off</span>
            </li>
          </ul>
          <p v-if="noDays" class="text-sm text-error" role="alert">Choose at least one working day.</p>
        </section>
      </template>

      <div class="flex justify-end">
        <UButton label="Save" :loading="saving" :disabled="!changed || noDays" :class="touch" @click="save" />
      </div>
    </template>
  </div>
</template>
