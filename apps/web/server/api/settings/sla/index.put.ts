export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const settings = await readValidatedBody(event, slaSettingsShape.parse)
  const current = await slaSettings()
  await setSetting('sla', settings)
  const changes = auditChanges({ ...current }, { ...settings })
  if (changes.changed?.length) {
    await audit(event, 'settings.sla.updated', { type: 'settings', id: 'sla', name: 'SLA timers' }, changes)
  }
  return settings
})
