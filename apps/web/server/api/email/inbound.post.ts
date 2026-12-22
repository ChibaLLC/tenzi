import { z } from 'zod'

/**
 * Takes one email message (docs/admin/email-tickets.md). The body is the message as it arrived (`message/rfc822`), or
 * what Mailgun, SendGrid and Postmark send when asked for the full message. The secret goes in `Authorization`, as a
 * bearer token or as the password of basic authentication for services that only take a URL.
 */
const address = z.string().trim().max(500).optional()
const fields = z.object({
  /** SendGrid: `email`; Mailgun: `body-mime`. */
  message: z.string().min(1).or(z.instanceof(File)),
  recipient: address,
  sender: address,
})
const postmark = z.object({
  RawEmail: z.string().min(1),
  OriginalRecipient: address,
})
const headers = z.object({
  'x-envelope-to': address,
  'x-envelope-from': address,
})

export default defineEventHandler(async (event): Promise<InboundResult> => {
  const config = await emailTicketsConfig(event)
  if (!config.enabled || !config.secret) throw createError({ status: 404, message: 'Email tickets are off' })
  if (!sentSecret(event, config.secret)) {
    await countFailureUnlessLimited(event, [authLimit('badCredential', clientAddressKey(event))])
    setResponseHeader(event, 'WWW-Authenticate', 'Basic realm="Tenzi"')
    throw createError({ status: 401, message: 'The secret does not match' })
  }
  // Before reading it. The form and base64 around a message add at most half again.
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_MESSAGE_BYTES * 1.5) {
    throw createError({ status: 413, message: 'The message is too large' })
  }
  return receiveEmail(event, await readMessage(event))
})

function sentSecret(event: Parameters<typeof getRequestHeader>[0], secret: string) {
  const [scheme, value = ''] = (getRequestHeader(event, 'authorization') ?? '').split(' ')
  if (scheme?.toLowerCase() === 'bearer') return safeEqual(value, secret)
  if (scheme?.toLowerCase() !== 'basic') return false
  try {
    const pair = atob(value)
    return safeEqual(pair.slice(pair.indexOf(':') + 1), secret)
  } catch {
    return false
  }
}

async function readMessage(event: Parameters<typeof getRequestHeader>[0]): Promise<InboundMessage> {
  const type = (getRequestHeader(event, 'content-type') ?? '').toLowerCase()
  const encoder = new TextEncoder()
  if (type.includes('multipart/form-data') || type.includes('x-www-form-urlencoded')) {
    const form = await readFormData(event)
    const input = parseFormFields(fields, {
      message: form.get('email') ?? form.get('body-mime') ?? undefined,
      recipient: form.get('recipient') ?? undefined,
      sender: form.get('sender') ?? undefined,
    })
    const raw =
      typeof input.message === 'string'
        ? encoder.encode(input.message)
        : new Uint8Array(await input.message.arrayBuffer())
    return { raw, to: input.recipient, from: input.sender }
  }
  if (type.includes('application/json')) {
    const input = await readValidatedBody(event, postmark.parse)
    return { raw: encoder.encode(input.RawEmail), to: input.OriginalRecipient }
  }
  const envelope = parseFormFields(headers, {
    'x-envelope-to': getRequestHeader(event, 'x-envelope-to'),
    'x-envelope-from': getRequestHeader(event, 'x-envelope-from'),
  })
  const body = await readRawBody(event, false)
  if (!body?.length) throw createError({ status: 400, message: 'Send the email message as the request body' })
  return { raw: new Uint8Array(body), to: envelope['x-envelope-to'], from: envelope['x-envelope-from'] }
}
