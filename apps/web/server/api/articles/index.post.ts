import { z } from 'zod'
import { db, schema } from 'hub:db'

export const body = z.object({
  parentId: z.number().int().positive().nullable().default(null),
  title: z.string().trim().max(ARTICLE_TITLE_MAX).default(''),
  body: z.string().max(ARTICLE_BODY_MAX).default(''),
})

export default defineEventHandler(async (event) => {
  const user = await requireStaff(event)
  const input = await readValidatedBody(event, body.parse)
  const items = await articleList()
  checkArticlePlace(items, input.parentId)
  const [article] = await db
    .insert(schema.articles)
    .values({
      parentId: input.parentId,
      // After the last one, even when deleting or moving left gaps in the order.
      position: nextArticlePosition(input.parentId),
      title: input.title,
      body: storedBody(input.body),
      creatorId: user.id,
      updatedById: user.id,
    })
    .returning()
  announceArticle(event, user, article!.id, null)
  return articleDTO(article!)
})
