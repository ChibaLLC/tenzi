import { allAddresses, mailHeader, parseAddress, type MailAddress, type ParsedMail } from './mime'

/** What to do with a message before anyone looks at it. Pure: tests/email-tickets.test.ts loads it. */

/** Put on every answer Tenzi emails, with a value only this workspace makes: seeing it come in means a loop. */
export const LOOP_HEADER = 'x-tenzi-origin'

const GMAIL_FORWARDING = 'forwarding-noreply@google.com'

/** A provider asking to confirm that it may forward mail to this address. */
export function isForwardingConfirmation(mail: ParsedMail) {
  if (mail.from?.address === GMAIL_FORWARDING) return true
  return isAutomatic(mail) && /forward/i.test(mail.subject) && /confirm|verif|code/i.test(mail.subject)
}

/** Out-of-office replies, bounces, newsletters and other mail no person wrote to support. */
export function isAutomatic(mail: ParsedMail, envelopeFrom?: string | null) {
  const submitted = mailHeader(mail, 'auto-submitted')?.trim().toLowerCase()
  if (submitted && !submitted.startsWith('no')) return true
  // Not `list`, nor List-Id: a support address that is a Google Group puts both on every customer's message.
  if (/^\s*(bulk|junk|auto[-_]reply)\b/i.test(mailHeader(mail, 'precedence') ?? '')) return true
  if (mailHeader(mail, 'x-autoreply') || mailHeader(mail, 'x-autorespond')) return true
  // One-click unsubscribe: newsletters have it, people don't.
  if (mailHeader(mail, 'list-unsubscribe-post')) return true
  if (envelopeFrom === '' || envelopeFrom === '<>' || mailHeader(mail, 'return-path')?.trim() === '<>') return true
  return /^(mailer-daemon|postmaster|bounces?)([+-].*)?@/.test(mail.from?.address ?? '')
}

/** Marked as spam by the mail service that received it. */
export function isMarkedSpam(mail: ParsedMail) {
  if (/^\s*yes\b/i.test(mailHeader(mail, 'x-spam-flag') ?? '')) return true
  if (/^\s*yes\b/i.test(mailHeader(mail, 'x-spam-status') ?? '')) return true
  return /^\s*spam\b/i.test(mailHeader(mail, 'x-ms-exchange-organization-spam') ?? '')
}

/**
 * Who the message is from, and so who gets the answer: the person behind a Google Group, else Reply-To (contact forms
 * send as the website and put the visitor there), else From. One address for both, so nobody can have an answer meant
 * for someone else sent to themselves.
 */
export function senderOf(mail: ParsedMail): MailAddress | null {
  const other = parseAddress(mailHeader(mail, 'x-original-from') ?? mailHeader(mail, 'reply-to') ?? '')
  if (!other || other.address === mail.from?.address) return mail.from
  return other
}

/**
 * Whether the sender's address is in doubt: the receiving service says its domain didn't send this (only the top
 * result counts, the one the last server added; the sender may have written the others), or the address isn't the
 * From that was checked.
 */
export function senderUnverified(mail: ParsedMail) {
  if (/\bdmarc\s*=\s*fail\b/i.test(mailHeader(mail, 'authentication-results') ?? '')) return true
  const domain = (address?: string) => address?.split('@')[1]
  return domain(senderOf(mail)?.address) !== domain(mail.from?.address)
}

/** Every address the message was delivered to, the envelope's first. */
export function recipients(mail: ParsedMail, envelopeTo?: string | null) {
  const names = ['delivered-to', 'x-original-to', 'x-forwarded-to', 'envelope-to', 'to', 'cc']
  const values = mail.headers.filter(([name]) => names.includes(name)).map(([, value]) => value)
  return [...new Set([envelopeTo ?? '', ...values].flatMap(allAddresses))]
}

/** `support+anything@in.example.com` → `support@in.example.com`. */
export function withoutTag(address: string) {
  return address.toLowerCase().replace(/\+[^@]*(?=@)/, '')
}

export const REPLY_TAG = /^[^@]+\+t(\d{1,12})-([0-9a-f]{20})@/

/** The name to show for a sender, or null when it is empty or looks like an address. */
export function senderName(name: string) {
  const clean = name
    // oxlint-disable-next-line no-control-regex -- control and direction characters can disguise a name
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim()
  return clean && !clean.includes('@') ? clean : null
}
