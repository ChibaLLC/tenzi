import remarkBreaks from 'remark-breaks'
import { stripBasePath } from '../../shared/utils/base-path'

interface Node {
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
}
/** Names the box of a task for screen readers, which would only say "checkbox". */
const namedTasks = () => (tree: Node) => {
  const visit = (node: Node) => {
    if (node.tagName === 'input' && node.properties) node.properties.ariaLabel = node.properties.checked ? 'Done' : 'Not done'
    node.children?.forEach(visit)
  }
  visit(tree)
}

/**
 * `parserOptions` for `<MDC>` on text people write: descriptions, comments, public issues. People outside the team and
 * GitHub write some of it, so MDC's features for trusted content are off:
 *  - no raw HTML (`<style>`, `<iframe>`, `<form>`… are dropped), and no MDC component syntax (`::card`, `:badge`);
 *  - links open in a new tab, without a referrer.
 *  - the boxes of tasks have a name for screen readers.
 * MDC itself still drops `on*` attributes and `javascript:` links. Single line breaks are kept, as on GitHub.
 */
export const userMarkdown = {
  remark: {
    plugins: {
      'remark-mdc': false,
      'remark-breaks': { instance: remarkBreaks },
    },
  },
  rehype: {
    options: { allowDangerousHtml: false },
    plugins: {
      'rehype-raw': false,
      'rehype-external-links': { options: { target: '_blank', rel: ['noopener', 'noreferrer', 'nofollow', 'ugc'] } },
      'named-tasks': { instance: namedTasks },
    },
  },
  toc: false,
} as const

/** `@name` of the people given, in bold, outside code. The article editor writes `@jane_doe` as `@jane\_doe`. */
export function boldMentions(text: string, names: string[]) {
  if (!names.length) return text
  const escaped = [...names]
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('_', '\\\\?_'))
  const pattern = new RegExp(`@(?:${escaped.join('|')})(?![\\w])`, 'g')
  // Odd parts are code (fenced blocks or inline spans) and stay as written.
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : part.replace(pattern, '**$&**')))
    .join('')
}

/**
 * Whether a link in a text is a stored file (`/files/12/guide.pdf`, with or without the base path). The app has no page
 * there: the link must leave the app, or the router shows "Page not found".
 */
export function isFileLink(href: string | undefined, base: string) {
  return !!href && /^\/files\/\d+\//.test(stripBasePath(base, href))
}
