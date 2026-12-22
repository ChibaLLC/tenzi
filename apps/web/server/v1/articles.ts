import type { H3Error, H3Event } from 'h3'
import { z } from 'zod'
import { db } from 'hub:db'
import createArticle from '../api/articles/index.post'
import saveArticle from '../api/articles/[id]/index.patch'

/**
 * Articles for scripts and AI assistants (`/api/v1/articles`). Every answer says whether an article is published, and
 * keeps what customers can read (`publishedTitle`, `publishedBody`) apart from the team's text (`title`, `body`).
 * There is no endpoint that publishes, moves or deletes: a person does that in the knowledge base.
 */
export const query = z.object({
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Words to look for; every one must match, so use one to three. Leave out to list every article'),
  status: z
    .enum(['published', 'internal'])
    .optional()
    .describe('`published` looks only in what customers can read; `internal` in articles that aren’t published'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

type Status = 'published' | 'internal'
const statusOf = (published: boolean): Status => (published ? 'published' : 'internal')

/** The help centre's address of an article, made of its published title: the team's newer one stays inside. */
const linkOf = (event: H3Event, id: number, publishedTitle: string | null) =>
  publicUrl(event, publicArticlePath(id, publishedTitle ?? ''))

export const list = defineEventHandler(async (event) => {
  await requireInternal(event)
  const input = await getValidatedQuery(event, query.parse)
  const { rows, total } = await articlePage(db, input)
  const items = rows.map(({ published, changed, ...row }) => ({
    ...row,
    status: statusOf(!!published),
    hasUnpublishedChanges: !!changed,
    publicUrl: published ? linkOf(event, row.id, row.publishedTitle) : null,
  }))
  return { items, total, page: input.page, pageSize: input.pageSize }
})

export const get = defineEventHandler(async (event) => {
  await requireInternal(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const row = await loadArticle(id)
  return {
    ...summary(event, await articleDTO(row)),
    body: shownBody(row.body),
    publishedTitle: row.publishedTitle,
    publishedBody: row.publishedBody === null ? null : shownBody(row.publishedBody),
  }
})

export const create = defineEventHandler(async (event) => summary(event, (await createArticle(event)) as ArticleDTO))

export const update = defineEventHandler(async (event) => {
  try {
    return summary(event, (await saveArticle(event)) as ArticleDTO)
  } catch (error) {
    const { data, message } = error as H3Error<{ code?: string }>
    if (data?.code !== 'article_changed') throw error
    throw apiError(
      409,
      'article_changed',
      `${message} after the revision you sent, so nothing was saved. Get the article again and make your change to its newer text.`,
    )
  }
})

/** What an article is, without its text: whoever just wrote it has that. */
function summary(event: H3Event, article: ArticleDTO) {
  return {
    id: article.id,
    parentId: article.parentId,
    title: article.title,
    status: statusOf(article.published),
    hasUnpublishedChanges: article.changed,
    publicUrl: article.publicPath && publicUrl(event, article.publicPath),
    revision: article.revision,
    updatedAt: article.updatedAt,
    updatedByName: article.updatedByName,
  }
}
