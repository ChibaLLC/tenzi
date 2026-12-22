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
  /** Addresses and @domains whose mail is ignored. */
  blocked: string[]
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
  blocked: 'Ignored: blocked sender',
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

const BLOCKED = /^(?:[^\s@<>()",;:\\+]{1,64})?@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
export const MAX_BLOCKED_SENDERS = 500

/**
 * Blocked senders as typed in Settings, one per line or separated by commas: `jane@example.com`, or `@example.com` for
 * everyone at a domain. Lower case, without repeats; `invalid` lists what isn't either.
 */
export function parseBlockedSenders(value: string) {
  const entries: string[] = []
  const invalid: string[] = []
  for (const item of value.split(/[\s,;]+/)) {
    const entry = item.trim().toLowerCase()
    if (!entry) continue
    if (!BLOCKED.test(entry) || entry.length > 254) invalid.push(item.trim())
    else if (!entries.includes(entry)) entries.push(entry)
  }
  return { entries, invalid }
}
