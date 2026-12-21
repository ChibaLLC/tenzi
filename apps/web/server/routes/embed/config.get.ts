/**
 * What `chat-widget.js` needs to draw the button, for websites an admin listed under Settings → Website chat. The only
 * answer other origins may read; it says nothing the public pages don't.
 */
export default defineEventHandler(async (event) => {
  const origin = getRequestHeader(event, 'origin')
  setResponseHeader(event, 'vary', 'Origin')
  const settings = await websiteChatSettings()
  // Same-origin requests (the preview in Settings) carry no Origin header.
  if (!settings.enabled || (origin && origin !== publicOrigin(event) && !siteAllowed(settings.sites, origin))) {
    throw createError({ status: 403, message: 'This website is not on the list under Settings > Website chat' })
  }
  if (origin) setResponseHeader(event, 'access-control-allow-origin', origin)
  setResponseHeader(event, 'cache-control', 'public, max-age=300')
  const branding = await readBranding()
  return {
    name: brandName(branding, event),
    color: ACCENT_COLORS[branding.accent],
    position: settings.position,
    theme: settings.theme,
  }
})
