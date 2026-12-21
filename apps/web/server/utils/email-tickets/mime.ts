import PostalMime, { addressParser, decodeWords } from 'postal-mime'

/**
 * Reads an email message with postal-mime, and gives the rest of the app only what it uses. No other file knows the
 * library. Strangers send these messages: the limits below stop one made to be slow, well above what real mail has.
 */
const LIMITS = {
  maxNestingDepth: 20,
  maxPartCount: 500,
  maxHeadersSize: 512 * 1024,
}

export interface MailAddress {
  name: string
  /** Lower case. */
  address: string
}

export interface MailFile {
  name: string
  contentType: string
  bytes: Uint8Array<ArrayBuffer>
  /** Shown inside the message (logos, pasted pictures) rather than attached to it. */
  inline: boolean
}

export interface ParsedMail {
  /** Every header, in order, names in lower case, values unfolded but not decoded. */
  headers: [name: string, value: string][]
  from: MailAddress | null
  subject: string
  messageId: string | null
  /** Message ids this one answers: In-Reply-To, then References from newest to oldest. */
  references: string[]
  text: string
  html: string
  files: MailFile[]
}

const ADDRESS = /^[^\s@<>()",;:\\]{1,64}@[a-z0-9.-]{1,253}$/

/** The first address in a From, To or Reply-To header. */
export function parseAddress(value: string): MailAddress | null {
  const first = addressParser(value, { flatten: true })[0]
  const address = first?.address?.trim().toLowerCase() ?? ''
  return first && ADDRESS.test(address) ? { name: decodeWords(first.name).trim(), address } : null
}

/** Every address found in a header, lower case, without names. */
export function allAddresses(value: string) {
  return (value.match(/[^\s@<>()",;:\\]{1,200}@[A-Za-z0-9.-]{1,253}/g) ?? []).map((a) => a.toLowerCase())
}

export function mailHeader(mail: Pick<ParsedMail, 'headers'>, name: string) {
  return mail.headers.find(([key]) => key === name)?.[1] ?? null
}

/** Rejects when the message goes over the limits. */
export async function parseMail(raw: Uint8Array): Promise<ParsedMail> {
  // A forwarded message stays a file of its own, so its text is never taken for the sender's.
  const email = await PostalMime.parse(raw, { ...LIMITS, forceRfc822Attachments: true })
  const headers = email.headers.map(({ key, value }): [string, string] => [key, value])
  const ids = (name: string) => (mailHeader({ headers }, name) ?? '').match(/<[^<>\s]{1,500}>/g) ?? []
  return {
    headers,
    from: parseAddress(mailHeader({ headers }, 'from') ?? ''),
    subject: (email.subject ?? '').replace(/\s+/g, ' ').trim(),
    messageId: ids('message-id')[0] ?? null,
    references: [...new Set([...ids('in-reply-to'), ...ids('references').reverse()])].slice(0, 50),
    text: (email.text ?? '').replace(/\r\n?/g, '\n').trim(),
    html: (email.html ?? '').replace(/\r\n?/g, '\n').trim(),
    files: email.attachments.flatMap((file) => {
      const bytes = new Uint8Array(file.content as ArrayBuffer)
      if (!bytes.length) return []
      return {
        name: file.filename || (file.mimeType === 'message/rfc822' ? 'message.eml' : 'file'),
        contentType: /^[\w.+-]+\/[\w.+-]+$/.test(file.mimeType) ? file.mimeType : 'application/octet-stream',
        bytes,
        inline: file.disposition === 'inline' || (!!file.contentId && file.disposition !== 'attachment'),
      }
    }),
  }
}
