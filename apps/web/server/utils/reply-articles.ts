import { publicArticlePath, tellingWords, type DraftArticle } from '../../shared/utils/articles'
import { relevantArticles, type ArticleDatabase } from './article-queries'

/** Articles for the built-in drafts (server/utils/ai-writing.ts): which ones, and how the model gets them. */
const MAX_ARTICLES = 3
/** Of each article's text, in characters. Three fit in one AI_INPUT_LIMIT. */
export const ARTICLE_EXCERPT = 2400

export interface ArticleReference {
  /** For the person who asked, to check the draft against. */
  shown: DraftArticle[]
  /** One text for each article, to be passed as untrusted. */
  texts: string[]
  /** What the model may do with them. Empty without articles. */
  rule: string
}

/**
 * The few articles that fit a ticket. For a reply to a customer (`internal` false), only published articles are looked
 * at, and only what the help centre shows of them: the team's text isn't even read from the database.
 */
export async function articlesForDraft(
  db: ArticleDatabase,
  about: string[],
  internal: boolean,
  link: (path: string) => string,
): Promise<ArticleReference> {
  const words = tellingWords(about)
  const found = await relevantArticles(db, words, internal, MAX_ARTICLES)
  const shown = found.map((article) => ({
    id: article.id,
    title: article.title || 'Untitled',
    published: article.published,
    path: internal ? `/articles/${article.id}` : publicArticlePath(article.id, article.title),
  }))
  const texts = found.map((article, i) =>
    [
      `Title: ${shown[i]!.title}`,
      `Link: ${link(shown[i]!.path)}`,
      ...(internal ? [article.published ? 'Published; this is the team’s copy.' : 'Internal: not published.'] : []),
      '',
      articleExcerpt(article.body, words, ARTICLE_EXCERPT),
    ].join('\n'),
  )
  return { shown, texts, rule: found.length ? (internal ? NOTE_RULE : REPLY_RULE) : '' }
}

/** A long text's part with the most of the words, from the start of a paragraph. */
export function articleExcerpt(body: string, words: string[], limit: number) {
  const text = body.trim()
  if (text.length <= limit) return text
  const starts = [0, ...[...text.matchAll(/\n\s*\n/g)].map((gap) => gap.index + gap[0].length)]
  const lower = text.toLowerCase()
  let best = { start: 0, hits: -1 }
  for (const start of starts) {
    const part = lower.slice(start, start + limit)
    const hits = words.filter((word) => part.includes(word)).length
    if (hits > best.hits) best = { start, hits }
  }
  const end = best.start + limit
  return `${best.start ? '[…]\n' : ''}${text.slice(best.start, end)}${end < text.length ? '\n[…]' : ''}`
}

const REPLY_RULE =
  'Each <article> is a published help article that may or may not fit. If one answers the question, use it and link to it in Markdown with its title and its Link. Leave out the ones that don’t fit, and don’t mention them.'
const NOTE_RULE =
  'Each <article> is from the team’s knowledge base and may or may not fit. If one helps, use it and link to it in Markdown with its title and its Link. If it is internal, say that it must not be quoted to the customer. Leave out the ones that don’t fit.'
