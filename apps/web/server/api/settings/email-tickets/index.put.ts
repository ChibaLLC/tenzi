import { z } from 'zod'

const body = z.object({
  enabled: z.boolean(),
  address: z
    .string()
    .max(300)
    .transform((value, ctx) => {
      if (!value.trim()) return ''
      const address = normaliseInboundAddress(value)
      if (address) return address
      ctx.addIssue({ code: 'custom', message: 'Enter an address like support@in.example.com, without a +' })
      return z.NEVER
    }),
})

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const input = await readValidatedBody(event, body.parse)
  const config = await emailTicketsConfig(event)
  if (input.enabled && !input.address && !config.addressPinned) {
    throw createError({ status: 400, message: 'Add the address messages arrive at first' })
  }
  const current = config.settings
  const next = { ...current, enabled: input.enabled, address: config.addressPinned ? current.address : input.address }
  await setSetting('email-tickets', next)
  const changes = auditChanges(
    { enabled: current.enabled, address: current.address },
    { enabled: next.enabled, address: next.address },
  )
  if (changes.changed?.length) {
    const target = { type: 'settings', id: 'email-tickets', name: 'Email tickets' } as const
    await audit(event, 'settings.email_tickets.updated', target, changes)
  }
  return emailTicketsView(event)
})
