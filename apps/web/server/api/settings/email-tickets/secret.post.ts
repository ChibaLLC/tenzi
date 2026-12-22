/** Makes a new secret for the service that delivers messages. Shown once; the old one stops working at once. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const config = await emailTicketsConfig(event)
  if (config.secretPinned) {
    throw createError({ status: 409, message: 'The secret is set by NUXT_INBOUND_EMAIL_SECRET' })
  }
  const secret = randomToken(24)
  await setSetting('email-tickets', { ...config.settings, secret: await encryptSecret(secret) })
  await audit(event, 'settings.email_tickets.secret_created', {
    type: 'settings',
    id: 'email-tickets',
    name: 'Email tickets',
  })
  return { secret }
})
