/** Cloudflare: messages an Email Routing rule sends to this Worker (docs/admin/email-tickets.md). */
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
    if (message.rawSize > MAX_MESSAGE_BYTES) return message.setReject('The message is too large')
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer())
    const input: InboundMessage = { raw, to: message.to, from: message.from }
    try {
      await runJobRoute({ cloudflare: { env, context } }, '/_jobs/inbound-email', await knownSiteOrigin(), input)
    } catch (error) {
      useLogger('email-tickets').error(
        'message from Email Routing not handled',
        error instanceof Error ? error.message : String(error),
      )
      message.setReject('The message could not be delivered')
    }
  })
})
