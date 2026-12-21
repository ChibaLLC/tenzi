/**
 * Sends a Content-Security-Policy with every page (shared/utils/csp.ts), so a script that slips into a page through
 * some bug can't run, and other sites can't frame Tenzi. It matters most when several sites share one host under
 * base paths (NUXT_APP_BASE_URL), where they share a browser origin.
 *
 * Nuxt writes a few inline scripts into each page (its config and payload loader, the colour-mode check); each one is
 * allowed by its SHA-256 hash, computed from the page being sent. NUXT_CONTENT_SECURITY_POLICY=report-only only
 * reports violations in the browser console; `off` sends no policy. Not in development (Vite's client needs more).
 *
 * The chat bubble's page may be framed by the websites an admin listed (rfcs/0006-website-chat.md).
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:response', async (response, { event }) => {
    // Who may frame the chat bubble's page is a setting of its own: sent whatever the policy's mode, and in development.
    const frameAncestors = isVisitorRequest(event) ? (await websiteChatSettings()).sites : []
    const mode = import.meta.dev ? 'off' : parseCspMode(useRuntimeConfig(event).contentSecurityPolicy)
    if (isVisitorRequest(event) && mode !== 'enforce') {
      response.headers ??= {}
      response.headers['content-security-policy'] = `frame-ancestors ${["'self'", ...frameAncestors].join(' ')}`
    }
    if (mode === 'off' || typeof response.body !== 'string') return
    const hashes = await Promise.all([...new Set(inlineScripts(response.body))].map(sha256Source))
    const captcha = await publicCaptcha(event).catch(() => null)
    const policy = contentSecurityPolicy({
      scriptHashes: hashes,
      captcha: captcha?.provider === 'turnstile' || captcha?.provider === 'recaptcha' ? captcha.provider : null,
      frameAncestors,
    })
    response.headers ??= {}
    response.headers[mode === 'report-only' ? 'content-security-policy-report-only' : 'content-security-policy'] =
      policy
  })
})

async function sha256Source(text: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  let binary = ''
  for (const byte of digest) binary += String.fromCharCode(byte)
  return `'sha256-${btoa(binary)}'`
}
