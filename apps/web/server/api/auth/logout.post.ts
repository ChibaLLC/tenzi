/** Signs this browser out. `url`: where to go next, to end the hosting service's sign-in too (managed mode). */
export default defineEventHandler(async (event) => {
  const { secure } = await getUserSession(event)
  const sid = await currentSessionId(event)
  if (sid) await endSession(sid)
  await clearUserSession(event)
  return { ok: true, url: secure?.viaService ? await serviceSignOutUrl(event) : null }
})
