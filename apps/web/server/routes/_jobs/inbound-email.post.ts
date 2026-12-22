/**
 * Internal: a message Cloudflare Email Routing handed to this Worker (plugins/inbound-email.ts). Answers the HTTP
 * status of a failure as `failed`, so the plugin can tell a message to refuse from one to try again.
 */
export default defineEventHandler(async (event) => {
  if (event.context.scheduledJob !== true) throw createError({ status: 404, message: 'Not found' })
  try {
    return await receiveEmail(event, event.context.jobInput as InboundMessage, { limitAll: false })
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    return { failed: status ?? 500, message: error instanceof Error ? error.message : String(error) }
  }
})
