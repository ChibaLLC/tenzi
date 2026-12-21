<script setup lang="ts">
/** Settings → Website chat: the chat button for the team's own website (rfcs/0006-website-chat.md). */
definePageMeta({ middleware: ['auth', 'admin'] })
useSeoMeta({ title: 'Website chat · Settings' })

interface WebsiteChatView {
  enabled: boolean
  sites: string[]
  position: (typeof WEBSITE_CHAT_POSITIONS)[number]
  theme: (typeof WEBSITE_CHAT_THEMES)[number]
  snippet: string
}

const toast = useToast()
const { data, error, refresh } = await useFetch<WebsiteChatView>('/api/settings/website-chat')

const state = reactive({
  enabled: false,
  sites: '',
  position: 'right' as WebsiteChatView['position'],
  theme: 'system' as WebsiteChatView['theme'],
})
watch(
  data,
  (value) => {
    if (!value) return
    Object.assign(state, {
      enabled: value.enabled,
      sites: value.sites.join('\n'),
      position: value.position,
      theme: value.theme,
    })
  },
  { immediate: true },
)
const sites = computed(() =>
  state.sites
    .split(/[\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean),
)
const problem = computed(() => {
  const wrong = sites.value.find((x) => !normaliseSite(x))
  if (wrong) return `“${wrong}” isn’t a website address.`
  return state.enabled && !sites.value.length ? 'Add the website the chat goes on.' : undefined
})

const positions = [
  { value: 'right', label: 'Bottom right' },
  { value: 'left', label: 'Bottom left' },
]
const themes = [
  { value: 'system', label: 'Match the visitor’s device' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const saving = ref(false)
async function save() {
  if (problem.value) return
  saving.value = true
  try {
    data.value = await $fetch<WebsiteChatView>('/api/settings/website-chat', {
      method: 'PUT',
      body: { ...state, sites: sites.value },
    })
    toast.add({ title: 'Website chat saved', color: 'success' })
  } catch (e) {
    toast.add({ title: errorMessage(e, 'Could not save'), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="space-y-8">
    <div>
      <h1 class="text-lg font-semibold text-highlighted">Website chat</h1>
      <p class="text-sm text-muted">A chat button for your own website. Messages arrive in Chats.</p>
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
          <p class="text-sm font-medium text-highlighted">Show the chat on your website</p>
          <USwitch v-model="state.enabled" aria-label="Show the chat on your website" />
        </div>

        <UFormField
          label="Websites"
          name="sites"
          help="One per line. Use https://*.example.com for every subdomain."
          :error="problem"
        >
          <UTextarea
            v-model="state.sites"
            :rows="3"
            autoresize
            class="w-full"
            :ui="{ base: 'font-mono' }"
            placeholder="https://www.example.com"
            spellcheck="false"
            autocapitalize="off"
          />
        </UFormField>

        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField label="Position" name="position">
            <USelect v-model="state.position" :items="positions" class="w-full" />
          </UFormField>
          <UFormField label="Appearance" name="theme">
            <USelect v-model="state.theme" :items="themes" class="w-full" />
          </UFormField>
        </div>

        <div class="flex justify-end">
          <UButton type="submit" label="Save" :loading="saving" :disabled="!!problem" />
        </div>
      </form>

      <section v-if="data.enabled" class="space-y-3">
        <div>
          <h2 class="text-sm font-semibold text-highlighted">Add it to your website</h2>
          <p class="text-sm text-muted">
            Paste this before <code class="font-mono">&lt;/body&gt;</code> on every page.
          </p>
        </div>
        <IntegrationsCodeBlock label="HTML" :code="data.snippet" />
      </section>
    </template>
  </div>
</template>
