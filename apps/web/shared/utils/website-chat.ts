// The chat bubble for other websites (rfcs/0006-website-chat.md). Pure: shared by the server, Settings and the tests.

/** Carries the visitor token from the chat's iframe, and a new token back. Present on every request it makes. */
export const VISITOR_HEADER = 'x-tenzi-visitor'

export const WEBSITE_CHAT_POSITIONS = ['right', 'left'] as const
export const WEBSITE_CHAT_THEMES = ['system', 'light', 'dark'] as const
export const WEBSITE_CHAT_MAX_SITES = 50

/**
 * A site as admins type it, as an origin: `example.com` → `https://example.com`. `https://*.example.com` covers every
 * subdomain. Paths are dropped, as a site is allowed as a whole. Null when it isn't a web address.
 */
export function normaliseSite(value: string): string | null {
  const text = value.trim()
  if (!text || /\s/.test(text)) return null
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`
  const wildcard = /^(https?:\/\/)\*\./i.test(full)
  let url: URL
  try {
    url = new URL(wildcard ? full.replace('*.', '') : full)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  // Only what a Content-Security-Policy source can hold: no `;`, `*` or spaces hidden in a host.
  if (url.username || url.password || !/^([a-z\d_-]+(\.[a-z\d_-]+)*|\[[a-f\d:.]+\])$/i.test(url.hostname)) return null
  // `*.com` would let in everyone.
  if (wildcard && !url.hostname.includes('.')) return null
  return wildcard ? `${url.protocol}//*.${url.host}` : url.origin
}

/** Whether a page on `origin` may show the chat, by the same rules the browser applies to `frame-ancestors`. */
export function siteAllowed(sites: readonly string[], origin: string | null | undefined): boolean {
  if (!origin) return false
  return sites.some((site) => {
    const wildcard = /^(https?:\/\/)\*(\..+)$/.exec(site)
    if (!wildcard) return site === origin
    return origin.startsWith(wildcard[1]!) && origin.endsWith(wildcard[2]!)
  })
}

/** What the visitor token may be used for, by path. Everything else is a 404 for the chat's iframe. */
const VISITOR_PATHS = [
  /^\/api\/conversations$/,
  /^\/api\/conversations\/\d+$/,
  /^\/api\/conversations\/\d+\/(messages|read)$/,
  /^\/api\/files\/\d+\/link$/,
  /^\/api\/public\//,
  /^\/api\/_auth\/session$/,
  /^\/api\/_nuxt_icon\//,
  /^\/api\/realtime\/ticket$/,
  /^\/_realtime\/poll$/,
]
export function visitorMayCall(path: string): boolean {
  return VISITOR_PATHS.some((pattern) => pattern.test(path))
}

/** The line to paste into a website. */
export function websiteChatSnippet(siteRoot: string): string {
  return `<script async src="${siteRoot.replace(/\/+$/, '')}/chat-widget.js"></script>`
}
