/**
 * Cloudflare: messages an Email Routing rule sends to this Worker (docs/admin/email-tickets.md).
 *
 * Email Routing can't be asked to deliver a message again later: `setReject` is a permanent error the sender sees. So
 * a message that can't be received for a passing reason is tried again a few seconds later, then kept in blob storage
 * and tried hourly (utils/email-tickets/held.ts). Only a message that can never be received (too large, unreadable) is
 * refused, and one that can't even be kept, as the last resort: the sender learns it didn't arrive, instead of it
 * vanishing.
 */
interface CloudflareEmail {
  message: {
    from: string
    to: string
    raw: ReadableStream<Uint8Array>
    rawSize: number
    setReject(reason: string): void
  }
  env: Record<string, unknown>
  context: { waitUntil(promise: Promise<unknown>): void }
}

export default defineNitroPlugin((nitroApp) => {
  const hook = nitroApp.hooks.hook as (name: string, run: (input: CloudflareEmail) => Promise<void>) => void
  hook('cloudflare:email', async ({ message, env, context }) => {
    const log = useLogger('email-tickets')
    if (message.rawSize > MAX_MESSAGE_BYTES) return message.setReject('The message is too large')
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer())
    const input: InboundMessage = { raw, to: message.to, from: message.from }

    for (let attempt = 0; ; attempt++) {
      let status: number | null
      try {
        const origin = await knownSiteOrigin()
        const result = (await runJobRoute({ cloudflare: { env, context } }, '/_jobs/inbound-email', origin, input)) as {
          failed?: number
          message?: string
        } | null
        status = result?.failed ?? null
        if (status !== null) log.warn('message from Email Routing not received', { status, error: result?.message })
      } catch (error) {
        status = 500
        log.warn('message from Email Routing not received', error instanceof Error ? error.message : String(error))
      }
      const step = routingStep(status, attempt)
      if (step === 'done') return
      if (step === 'reject') return message.setReject('The message could not be read')
      if (step === 'retry') {
        await new Promise((resolve) => setTimeout(resolve, ROUTING_RETRY_MS[attempt]))
        continue
      }
      try {
        await holdInboundEmail(input)
      } catch (error) {
        log.error('message from Email Routing lost', error instanceof Error ? error.message : String(error))
        message.setReject('The message could not be delivered. Please try again later.')
      }
      return
    }
  })
})
