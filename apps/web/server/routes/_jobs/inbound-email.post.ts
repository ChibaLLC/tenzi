/** Internal: a message Cloudflare Email Routing handed to this Worker (plugins/inbound-email.ts). */
export default defineEventHandler(async (event) => {
  if (event.context.scheduledJob !== true) throw createError({ status: 404, message: 'Not found' })
  return receiveEmail(event, event.context.jobInput as InboundMessage)
})
