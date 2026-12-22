import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from 'hub:db'

export const body = z.object({
  title: z.string().trim().max(ARTICLE_TITLE_MAX),
  body: z.string().max(ARTICLE_BODY_MAX, 'The article is too long'),
  /** The version these changes were made to. Someone else's newer one is never written over: that answers 409. */
  revision: z.number().int().positive(),
})

export default defineEventHandler(async (event) => {
  const user = await requireStaff(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, body.parse)
  const current = await loadArticle(id)
  const text = storedBody(input.body)
  if (current.title === input.title && current.body === text) return articleDTO(current)

  const [saved] = await db
    .update(schema.articles)
    .set({
      title: input.title,
      body: text,
      revision: input.revision + 1,
      updatedById: user.id,
      updatedAt: new Date(),
    })
    // Checked by the database in the same step, so two saves at once can't both win.
    .where(and(eq(schema.articles.id, id), eq(schema.articles.revision, input.revision)))
    .returning()
  if (!saved) {
    const row = await loadArticle(id)
    const latest = await articleDTO(row)
    // The same words already went in, from another save of the same version: nothing is lost.
    if (row.title === input.title && row.body === text) return latest
    throw createError({
      status: 409,
      message: `${latest.updatedByName ?? 'Someone'} changed this article`,
      data: { code: 'article_changed', article: latest },
    })
  }
  const dto = await articleDTO(saved)
  announceArticle(event, user, id, saved.revision, dto)
  articleChangedElsewhere(event, id)
  await notifyArticleMentions(event, user, current.body, saved)
  return dto
})
