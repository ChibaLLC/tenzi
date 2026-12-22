import { z } from 'zod'

const query = z.object({ q: z.string().trim().max(200).optional() })

/** The knowledge base's articles, or those that match `q`, for the team. */
export default defineEventHandler(async (event) => {
  await requireInternal(event)
  const { q } = await getValidatedQuery(event, query.parse)
  return q ? searchArticles(q, 20) : articleList()
})
