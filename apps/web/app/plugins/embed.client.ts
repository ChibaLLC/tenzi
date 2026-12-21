/**
 * The chat bubble on another website (pages/embed/chat.vue, rfcs/0006-website-chat.md). Its iframe can't rely on
 * cookies, so every request carries the visitor token instead, and the realtime socket opens with a one-time ticket.
 * Registered before the realtime plugin, which connects as soon as the visitor is known.
 */
const KEY = 'tenzi-visitor'

export default defineNuxtPlugin(async () => {
  const base = useRuntimeConfig().app.baseURL
  if (stripBasePath(base, location.pathname).replace(/\/$/, '') !== '/embed/chat') return

  let token = ''
  try {
    token = localStorage.getItem(KEY) ?? ''
  } catch {
    // Storage is blocked: the conversation lasts as long as the page.
  }
  const keep = (value: string) => {
    token = value
    try {
      if (value) localStorage.setItem(KEY, value)
      else localStorage.removeItem(KEY)
    } catch {}
  }

  const withToken = globalThis.$fetch.create({
    credentials: 'omit',
    onRequest({ options }) {
      const headers = new Headers(options.headers as HeadersInit | undefined)
      headers.set(VISITOR_HEADER, token)
      options.headers = headers
    },
    onResponse({ response }) {
      const next = response.headers.get(VISITOR_HEADER)
      if (next) keep(next)
    },
  })
  globalThis.$fetch = withToken as typeof globalThis.$fetch
  setRealtimeEndpoint({
    url: (path) => new URL(joinBasePath(base, path), location.href).toString(),
    ticket: async () => (await $fetch<{ ticket: string }>('/api/realtime/ticket', { method: 'POST' })).ticket,
  })

  if (!token) return
  const { fetch: fetchSession, loggedIn } = useUserSession()
  await fetchSession()
  // The token no longer stands for anyone (it ended, or the account is gone): start again as a new visitor.
  if (!loggedIn.value) keep('')
})
