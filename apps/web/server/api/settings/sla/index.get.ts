/** Settings → SLA timers. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return slaSettings()
})
