<script setup lang="ts">
/** Settings → Email tickets: messages to the support address become tickets (rfcs/0007-email-tickets.md). */
definePageMeta({ middleware: ['auth', 'admin'] })
useSeoMeta({ title: 'Email tickets · Settings' })

const toast = useToast()
const { data, error, refresh } = await useFetch<EmailTicketsView>('/api/settings/email-tickets')

const state = reactive({ enabled: false, address: '', blocked: '' })
watch(
  data,
  (value) => {
    if (value)
      Object.assign(state, { enabled: value.enabled, address: value.address, blocked: value.blocked.join('\n') })
  },
  { immediate: true },
)
const addressProblem = computed(() => {
  if (state.address.trim() && !normaliseInboundAddress(state.address)) return 'Enter an address without a +.'
  return state.enabled && !state.address.trim() ? 'Add the address messages arrive at.' : undefined
})
const blocked = computed(() => parseBlockedSenders(state.blocked))
const blockedProblem = computed(() => {
  const { entries, invalid } = blocked.value
  if (invalid.length) return `Not an address or @domain: ${invalid.slice(0, 3).join(', ')}`
  return entries.length > MAX_BLOCKED_SENDERS ? `Block at most ${MAX_BLOCKED_SENDERS} senders.` : undefined
})
const problem = computed(() => addressProblem.value ?? blockedProblem.value)

const saving = ref(false)
async function save() {
  if (problem.value) return
  saving.value = true
  try {
    data.value = await $fetch<EmailTicketsView>('/api/settings/email-tickets', {
      method: 'PUT',
      body: { enabled: state.enabled, address: state.address, blocked: blocked.value.entries },
    })
    toast.add({ title: 'Email tickets saved', color: 'success' })
  } catch (e) {
    toast.add({ title: errorMessage(e, 'Could not save'), color: 'error' })
  } finally {
    saving.value = false
  }
}

const secret = ref<string | null>(null)
const making = ref(false)
async function makeSecret() {
  if (data.value?.secretSet && !confirm('Make a new secret? The old one stops working at once.')) return
  making.value = true
  try {
    const result = await $fetch<{ secret: string }>('/api/settings/email-tickets/secret', { method: 'POST' })
    secret.value = result.secret
    await refresh()
  } catch (e) {
    toast.add({ title: errorMessage(e, 'Could not make a secret'), color: 'error' })
  } finally {
    making.value = false
  }
}

const confirmation = computed(() => data.value?.messages.find((m) => m.text))
</script>

<template>
  <div class="space-y-8">
    <div>
      <h1 class="text-lg font-semibold text-highlighted">Email tickets</h1>
      <p class="text-sm text-muted">Messages to your support address open tickets. Replies go back by email.</p>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      title="Couldn’t load these settings"
      description="Check your connection, then try again."
      :actions="[{ label: 'Try again', color: 'neutral', variant: 'outline', onClick: () => refresh() }]"
    />

    <template v-else-if="data">
      <form class="space-y-6" @submit.prevent="save">
        <div class="flex items-center justify-between gap-4 rounded-[10px] border border-default px-4 py-3">
          <p class="text-sm font-medium text-highlighted">Turn email into tickets</p>
          <USwitch v-model="state.enabled" aria-label="Turn email into tickets" />
        </div>

        <UFormField
          label="Inbound address"
          name="address"
          :help="
            data.addressPinned ? 'Set by your deployment.' : 'Where messages arrive. Forward your support address here.'
          "
          :error="addressProblem"
        >
          <UInput
            v-model="state.address"
            class="w-full"
            type="email"
            placeholder="support@in.example.com"
            autocapitalize="off"
            spellcheck="false"
            :disabled="data.addressPinned"
          />
        </UFormField>

        <UFormField
          label="Blocked senders"
          name="blocked"
          help="Messages from these are ignored. One per line: an address, or @example.com for everyone at a domain."
          :error="blockedProblem"
        >
          <UTextarea
            v-model="state.blocked"
            class="w-full"
            :rows="3"
            placeholder="spam@example.com"
            autocapitalize="off"
            spellcheck="false"
          />
        </UFormField>

        <div class="flex justify-end">
          <UButton type="submit" label="Save" :loading="saving" :disabled="!!problem" />
        </div>
      </form>

      <UAlert
        v-if="data.enabled && !data.canSend"
        color="warning"
        variant="subtle"
        title="Replies can’t be sent yet"
        description="Set up sending under Email first."
        :actions="[{ label: 'Open Email', color: 'neutral', variant: 'outline', to: '/settings/email' }]"
      />

      <section v-if="confirmation" class="space-y-3">
        <div>
          <h2 class="text-sm font-semibold text-highlighted">Confirm forwarding</h2>
          <p class="text-sm text-muted">From {{ confirmation.address }}. Only use it if you just set up forwarding.</p>
        </div>
        <p class="rounded-[10px] border border-default px-4 py-3 text-sm break-words whitespace-pre-wrap text-default">
          {{ confirmation.text }}
        </p>
      </section>

      <section v-if="data.enabled" class="space-y-3">
        <div>
          <h2 class="text-sm font-semibold text-highlighted">Deliver messages to Tenzi</h2>
          <p class="text-sm text-muted">Your mail service posts each message here, with the secret.</p>
        </div>
        <IntegrationsCodeBlock label="Address" :code="data.endpoint" />
        <IntegrationsCodeBlock v-if="secret" label="Secret, shown once" :code="secret" />
        <p v-if="data.secretPinned" class="text-sm text-muted">The secret is set by your deployment.</p>
        <UButton
          v-else-if="!secret"
          color="neutral"
          variant="outline"
          :label="data.secretSet ? 'Make a new secret' : 'Make a secret'"
          :loading="making"
          @click="makeSecret"
        />
      </section>

      <section v-if="data.messages.length" class="space-y-3">
        <h2 class="text-sm font-semibold text-highlighted">Recent messages</h2>
        <ul class="divide-y divide-default rounded-[10px] border border-default">
          <li v-for="message in data.messages" :key="message.id" class="flex items-start gap-4 px-4 py-3 text-sm">
            <div class="min-w-0 flex-1">
              <p class="truncate text-highlighted">{{ message.subject || 'No subject' }}</p>
              <p class="truncate text-muted">{{ message.address || 'Unknown sender' }}</p>
            </div>
            <div class="shrink-0 text-right">
              <ULink v-if="message.ticketId" :to="`/tickets/${message.ticketId}`" class="text-primary">
                {{ EMAIL_OUTCOMES[message.outcome] ?? message.outcome }}
              </ULink>
              <p v-else class="text-default">{{ EMAIL_OUTCOMES[message.outcome] ?? message.outcome }}</p>
              <NuxtTime :datetime="message.createdAt" relative class="text-muted" />
            </div>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
