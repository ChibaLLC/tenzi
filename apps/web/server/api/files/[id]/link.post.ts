import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from 'hub:db'

const params = z.object({ id: z.coerce.number().int().positive() })

/**
 * A download link for an attachment that works without signing in for a few minutes, for the phone apps: they hand
 * files to the system browser or viewer, which has no session (server/utils/file-links.ts).
 */
export default defineEventHandler(async (event) => {
  const viewer = await withFreshRole(isVisitorRequest(event) ? await requireUser(event) : await requireMember(event))
  const { id } = await getValidatedRouterParams(event, params.parse)
  const file = await db.query.attachments.findFirst({ where: eq(schema.attachments.id, id) })
  if (!file || !(await attachmentVisibleTo(viewer, file))) throw createError({ status: 404, message: 'File not found' })
  // The chat bubble shows files in the thread itself, so its links last as long as someone may keep a page open.
  const ttl = isVisitorRequest(event) ? VISITOR_FILE_LINK_TTL_MS : FILE_LINK_TTL_MS
  return { url: await fileLinkUrl(event, file, viewer.id, ttl), expiresIn: ttl / 1000 }
})
