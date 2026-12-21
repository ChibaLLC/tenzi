/** Settings → Website chat. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return { ...(await websiteChatSettings()), snippet: websiteChatSnippet(publicRoot(event)) }
})
