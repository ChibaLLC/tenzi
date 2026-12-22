import { eq } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import type { ArticleSaved } from '../../utils/article-live/store'

/** Internal: people writing together saved an article (server/utils/article-live). */
export default defineEventHandler(async (event) => {
  if (event.context.scheduledJob !== true) throw createError({ status: 404, message: 'Not found' })
  const { id, revision, byId, before } = event.context.jobInput as ArticleSaved
  const user = byId ? await db.query.users.findFirst({ where: eq(schema.users.id, byId) }) : null
  if (!user) return null
  const by = toPublicUser(user)
  const article = await loadArticle(id)
  announceArticle(event, by, id, revision, await articleDTO(article))
  await notifyArticleMentions(event, by, before, article)
  return null
})
