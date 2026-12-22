import type { H3Event } from 'h3'
import { z } from 'zod'

/** Settings → Email tickets, stored under `email-tickets` (rfcs/0007-email-tickets.md). */
export const emailTicketsShape = z.object({
  enabled: z.boolean().default(false),
  /** The address messages arrive at, without a tag. */
  address: z.string().default(''),
  /** Senders whose messages are ignored: addresses, or `@domain` for a whole domain. Lower case. */
  blocked: z.array(z.string()).default([]),
  /** Encrypted. The service that delivers messages sends it along. */
  secret: z.string().nullable().default(null),
})
export type EmailTicketsSettings = z.output<typeof emailTicketsShape>

export async function emailTicketsSettings(): Promise<EmailTicketsSettings> {
  return (await getSetting('email-tickets', emailTicketsShape)) ?? emailTicketsShape.parse({})
}

/** The settings in effect: the environment wins over what is saved. */
export async function emailTicketsConfig(event: H3Event) {
  const env = useRuntimeConfig(event).inboundEmail
  const settings = await emailTicketsSettings()
  const pinned = normaliseInboundAddress(env.address ?? '')
  const address = pinned ?? settings.address
  return {
    settings,
    enabled: settings.enabled && !!address,
    address,
    addressPinned: !!pinned,
    secretPinned: !!env.secret,
    secret: env.secret ? String(env.secret) : await decryptSecret(settings.secret),
  }
}

const replySigner = createSigner('tenzi:email-reply')

/** Lower-case hex: mail servers may change the case of an address, which would break base64. */
async function replySignature(ticketId: number) {
  const signature = await replySigner.sign(`ticket:${ticketId}`)
  return (await sha256(signature)).slice(0, 20)
}

/** `support@in.example.com` → `support+t42-<signature>@in.example.com`: a reply to it lands on ticket 42. */
export async function replyAddress(address: string, ticketId: number) {
  const at = address.lastIndexOf('@')
  return `${address.slice(0, at)}+t${ticketId}-${await replySignature(ticketId)}${address.slice(at)}`
}

/** The ticket a reply address stands for, or null when the signature isn't ours. */
export async function ticketFromReplyAddress(address: string) {
  const match = address.match(REPLY_TAG)
  if (!match) return null
  const id = Number(match[1])
  return safeEqual(await replySignature(id), match[2]!) ? id : null
}

/** What LOOP_HEADER carries: the same for every message from this workspace, meaningless to anyone else. */
export async function loopToken() {
  return (await replySigner.sign('origin')).slice(0, 22)
}
