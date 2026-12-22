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

  // On the browser's `fetch`, not Nuxt's `$fetch`: Nuxt's composables keep the `$fetch` made when the app loaded, so
  // replacing that one later would leave their calls without the token.
  const plainFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href)
    const path = stripBasePath(base, url.pathname)
    if (url.origin !== location.origin || !/^\/(api|_realtime)\//.test(path)) return plainFetch(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    // Never empty: Cloudflare drops empty headers, and the server would take a new visitor for an ordinary guest.
    headers.set(VISITOR_HEADER, token || 'new')
    const response = await plainFetch(input, { ...init, headers, credentials: 'omit' })
    const next = response.headers.get(VISITOR_HEADER)
    if (next) keep(next)
    return response
  }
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
