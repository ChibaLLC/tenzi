import { z } from 'zod'

const query = z.object({
  /** Search: every word must match. */
  q: z.string().trim().max(200).optional(),
  /** A question somebody is about to ask: the three articles most likely to answer it. */
  question: z.string().trim().max(200).optional(),
})

/** The help centre's articles. No account needed. */
export default defineEventHandler(async (event) => {
  const { q, question } = await getValidatedQuery(event, query.parse)
  if (question !== undefined) return searchPublicArticles(questionWords(question), 3, false)
  return q ? searchPublicArticles(searchWords(q), 20, true) : publicArticleList()
})
