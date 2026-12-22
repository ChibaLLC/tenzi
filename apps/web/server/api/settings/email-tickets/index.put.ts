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
  /** Left out: unchanged. */
  blocked: z
    .array(z.string().max(254))
    .max(MAX_BLOCKED_SENDERS)
    .transform((values, ctx) => {
      const { entries, invalid } = parseBlockedSenders(values.join('\n'))
      if (!invalid.length) return entries
      ctx.addIssue({ code: 'custom', message: `Not an address or @domain: ${invalid.slice(0, 3).join(', ')}` })
      return z.NEVER
    })
    .optional(),
})

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const input = await readValidatedBody(event, body.parse)
  const config = await emailTicketsConfig(event)
  if (input.enabled && !input.address && !config.addressPinned) {
    throw createError({ status: 400, message: 'Add the address messages arrive at first' })
  }
  const current = config.settings
  const next = {
    ...current,
    enabled: input.enabled,
    address: config.addressPinned ? current.address : input.address,
    blocked: input.blocked ?? current.blocked,
  }
  await setSetting('email-tickets', next)
  // How many senders are blocked, not who: the audit log keeps no customers' addresses.
  const changes = auditChanges(
    { enabled: current.enabled, address: current.address, blockedSenders: current.blocked.length },
    { enabled: next.enabled, address: next.address, blockedSenders: next.blocked.length },
  )
  if (changes.changed?.length) {
    const target = { type: 'settings', id: 'email-tickets', name: 'Email tickets' } as const
    await audit(event, 'settings.email_tickets.updated', target, changes)
  }
  return emailTicketsView(event)
})
