/** Email that turns into tickets (rfcs/0007-email-tickets.md): shared by the server and Settings. */

export interface EmailMessageView {
  id: number
  address: string
  subject: string
  outcome: string
  ticketId: number | null
  /** The text of a forwarding confirmation. */
  text: string | null
  createdAt: string | number | Date
}

export interface EmailTicketsView {
  enabled: boolean
  address: string
  /** Set by the deployment (NUXT_INBOUND_EMAIL_*): read-only in Settings. */
  addressPinned: boolean
  secretPinned: boolean
  secretSet: boolean
  /** Where a mail service sends messages. */
  endpoint: string
  /** Whether Tenzi can send email, so replies reach the customer. */
  canSend: boolean
  messages: EmailMessageView[]
}

/** What happened to a message, in the words of Settings → Email tickets. */
export const EMAIL_OUTCOMES: Record<string, string> = {
  receiving: 'Being read',
  ticket: 'Opened a ticket',
  reply: 'Added to a ticket',
  confirmation: 'Forwarding confirmation',
  automatic: 'Ignored: automatic message',
  loop: 'Ignored: sent by Tenzi',
  spam: 'Ignored: marked as spam',
  blocked: 'Ignored: suspended sender',
  limited: 'Ignored: too many messages',
  unreadable: 'Ignored: no sender',
  sent: 'Reply sent',
  failed: 'Reply could not be sent',
}

const ADDRESS = /^[^\s@<>()",;:\\+]{1,40}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

/** A usable inbound address, lower case, or null. `+` is reserved for finding the ticket a reply belongs to. */
export function normaliseInboundAddress(value: string) {
  const address = value.trim().toLowerCase()
  return address.length <= 200 && ADDRESS.test(address) ? address : null
}
