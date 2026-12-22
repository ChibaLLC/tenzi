import type { H3Event } from 'h3'
import { desc, eq } from 'drizzle-orm'
import { db, schema } from 'hub:db'

/** Settings → Email tickets. The secret is never returned. */
export async function emailTicketsView(event: H3Event): Promise<EmailTicketsView> {
  const [config, mail, messages] = await Promise.all([
    emailTicketsConfig(event),
    mailConfig(event),
    db
      .select({
        id: schema.emailMessages.id,
        address: schema.emailMessages.address,
        subject: schema.emailMessages.subject,
        outcome: schema.emailMessages.outcome,
        ticketId: schema.emailMessages.ticketId,
        text: schema.emailMessages.text,
        createdAt: schema.emailMessages.createdAt,
      })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.direction, 'in'))
      .orderBy(desc(schema.emailMessages.id))
      .limit(20),
  ])
  return {
    enabled: config.settings.enabled,
    address: config.address,
    addressPinned: config.addressPinned,
    secretPinned: config.secretPinned,
    secretSet: !!config.secret,
    endpoint: publicUrl(event, '/api/email/inbound'),
    canSend: !!mail.from && mail.transport !== 'none',
    blocked: config.settings.blocked,
    messages,
  }
}
