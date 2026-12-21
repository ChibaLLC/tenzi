/** Settings → Email tickets. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return emailTicketsView(event)
})
