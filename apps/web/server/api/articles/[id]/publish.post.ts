import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from 'hub:db'

const body = z.object({
  published: z.boolean(),
  /** The version the person sees, so nobody publishes text they haven't read. */
  revision: z.number().int().positive(),
})

/** Copies the title and text to the help centre, or takes the article out of it. */
export default defineEventHandler(async (event) => {
  const user = await requireStaff(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const input = await readValidatedBody(event, body.parse)
  const current = await loadArticle(id)
  if (input.published && !current.title) throw createError({ status: 400, message: 'Give the article a title first' })
  const [saved] = await db
    .update(schema.articles)
    .set(
      input.published
        ? { publishedTitle: current.title, publishedBody: current.body, publishedAt: new Date() }
        : { publishedTitle: null, publishedBody: null, publishedAt: null },
    )
    .where(
      and(
        eq(schema.articles.id, id),
        input.published ? eq(schema.articles.revision, input.revision) : undefined,
        input.published ? eq(schema.articles.revision, current.revision) : undefined,
      ),
    )
    .returning()
  if (!saved) {
    const latest = await articleDTO(await loadArticle(id))
    throw createError({
      status: 409,
      message: `${latest.updatedByName ?? 'Someone'} changed this article`,
      data: { code: 'article_changed', article: latest },
    })
  }
  const dto = await articleDTO(saved)
  announceArticle(event, user, id, saved.revision, dto)
  return dto
})
