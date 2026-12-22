import { z } from 'zod'

const body = z.object({
  parentId: z.number().int().positive().nullable(),
  /** Its place among the articles there, from 0. */
  index: z.number().int().min(0).max(100_000),
})

export default defineEventHandler(async (event) => {
  const user = await requireStaff(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, body.parse)
  await loadArticle(id)
  const items = await articleList()
  checkArticlePlace(items, input.parentId, id)
  await placeArticle(items, id, input.parentId, input.index)
  announceArticle(event, user, id, null)
  return articleList()
})
