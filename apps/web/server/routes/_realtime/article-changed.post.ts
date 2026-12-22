import { z } from 'zod'

const body = z.object({ ids: z.array(z.number().int().positive()) })

/** Inside the Cloudflare Durable Object only, as `publish`: the Worker says an article changed, or is gone. */
export default defineEventHandler(async (event) => {
  const durable = event.context.cloudflare?.durable
  if (!durable) throw createError({ status: 404 })
  const { ids } = await readValidatedBody(event, body.parse)
  await Promise.all(ids.map((id) => articleChangedHere(id, durable)))
  return { ok: true }
})
