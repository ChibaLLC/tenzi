/** Turns the text of an email into the text of a ticket or reply. Pure: tests/email-tickets.test.ts loads it. */

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  copy: '©',
  euro: '€',
  zwnj: '',
}

function decodeEntities(text: string) {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[String(name).toLowerCase()] ?? all
    const code = dec ? Number(dec) : parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
  })
}

const BLOCKS = new Set(['p', 'div', 'tr', 'table', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'section'])
const PARAGRAPHS = new Set(['p', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote'])
const SKIPPED = ['script', 'style', 'head', 'title', 'template']

/** Readable text from an HTML message: links and list items kept, `blockquote` as `>` lines. */
export function htmlToText(source: string) {
  const html = source.slice(0, 1_000_000)
  const lines: string[] = []
  let line = ''
  let quote = 0
  let link: { href: string; start: number } | null = null
  const end = (blank = false) => {
    const text = line.replace(/[ \t\n\r\f]+/g, ' ').trim()
    const prefix = quote ? `${'>'.repeat(Math.min(quote, 5))} ` : ''
    if (text) lines.push(prefix + text)
    if (blank && lines.length && lines.at(-1) !== '') lines.push('')
    line = ''
    link = null
  }
  let at = 0
  while (at < html.length) {
    const open = html.indexOf('<', at)
    if (open < 0) {
      line += decodeEntities(html.slice(at))
      break
    }
    line += decodeEntities(html.slice(at, open))
    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open)
      if (close < 0) break
      at = close + 3
      continue
    }
    const close = html.indexOf('>', open)
    if (close < 0) break
    const tag = html.slice(open + 1, close)
    at = close + 1
    const name = tag.match(/^\/?([a-z][a-z0-9]*)/i)?.[1]?.toLowerCase()
    if (!name) continue
    const closing = tag.startsWith('/')
    if (!closing && SKIPPED.includes(name)) {
      const stop = new RegExp(`</${name}`, 'gi')
      stop.lastIndex = at
      const found = stop.exec(html)
      if (!found) break
      at = found.index
    } else if (name === 'br') {
      const text = line
      end()
      if (!text.trim()) lines.push(quote ? '>' : '')
    } else if (name === 'blockquote') {
      end(true)
      quote = Math.max(0, quote + (closing ? -1 : 1))
    } else if (name === 'li') {
      end()
      if (!closing) line = '- '
    } else if (name === 'a') {
      if (closing) {
        const label = link ? line.slice((link as { start: number }).start).trim() : ''
        const href = link ? (link as { href: string }).href : ''
        if (/^https?:\/\//i.test(href) && label && !label.includes(href.replace(/\/$/, ''))) line += ` (${href})`
        link = null
      } else {
        const href = tag.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
        link = { href: decodeEntities(href?.[1] ?? href?.[2] ?? href?.[3] ?? '').trim(), start: line.length }
      }
    } else if (name === 'td' || name === 'th') line += ' '
    else if (BLOCKS.has(name)) end(PARAGRAPHS.has(name))
  }
  end()
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** "On Tuesday, Jane wrote:" in whatever language: ends with a colon and names an address or a date. */
function attribution(text: string) {
  return text.length <= 400 && /[::]\s*$/.test(text) && (/@/.test(text) || /\d{1,4}/.test(text))
}

/**
 * A reply without the conversation quoted under it. Cuts only at the end: text written between quoted lines keeps its
 * quotes, and a reply that would end up empty is returned as it was.
 */
export function stripQuoted(text: string) {
  let lines = text.split('\n')

  // Outlook: a separator, or a block of From / Sent / To / Subject lines, then the whole history.
  const cut = lines.findIndex((line, i) => {
    const value = line.trim()
    if (/^-{3,}\s*(original message|ursprüngliche nachricht|message d'origine|mensaje original)\s*-{3,}$/i.test(value))
      return true
    if (!/^[*_]*from:?[*_]*:?\s.*@/i.test(value)) return false
    const next = lines
      .slice(i + 1, i + 6)
      .map((l) => l.trim().replace(/^[*_]+/, ''))
      .join('\n')
    return /^(sent|date):?/im.test(next) && /^subject:?/im.test(next)
  })
  if (cut > 0) {
    lines = lines.slice(0, cut)
    while (lines.length && /^[\s_-]*$/.test(lines.at(-1)!)) lines.pop()
  }

  let end = lines.length
  while (end && (!lines[end - 1]!.trim() || lines[end - 1]!.startsWith('>'))) end--
  if (lines.slice(end).some((l) => l.startsWith('>'))) {
    // The line that introduces the quote, sometimes wrapped over two or three, so the longest match first.
    for (let size = Math.min(3, end); size; size--) {
      const intro = lines.slice(end - size, end)
      if (intro.some((l) => !l.trim())) continue
      const first = intro[0]!.trim()
      const startsLikeIt = size === 1 || /^(on|am|le|el|il|em|op|den|w dniu|dnia)\s/i.test(first)
      if (startsLikeIt && attribution(intro.join(' ').trim())) {
        end -= size
        break
      }
    }
    lines = lines.slice(0, end)
  }
  const result = lines.join('\n').trim()
  return result || text.trim()
}

/** The subject without the "Re:" and "Fwd:" in front, short enough for a ticket title. Null when nothing is left. */
export function ticketTitleFrom(subject: string) {
  let title = subject.trim()
  for (let i = 0; i < 10; i++) {
    const next = title.replace(/^(re|fwd?|aw|wg|sv|vs|antw|tr|rv|enc)(\[\d+\])?\s*:\s*/i, '')
    if (next === title) break
    title = next
  }
  if (!title) return null
  return title.length > 140 ? `${title.slice(0, 139)}…` : title
}

/** Part of a line of an email: plain text, or text that is bold, code or a link. */
export interface ReplyPiece {
  text: string
  bold?: boolean
  code?: boolean
  href?: string
}

const MARKS =
  /`([^`]{1,500})`|\*\*([^*]{1,500})\*\*|!?\[([^\]]{0,300})\]\((https?:\/\/[^\s)]{1,2000})\)|(https?:\/\/[^\s<]{1,2000}[^\s<.,;:!?)'])/g

function pieces(line: string, bold = false): ReplyPiece[] {
  const found: ReplyPiece[] = []
  const add = (piece: ReplyPiece) => piece.text && found.push(bold ? { ...piece, bold } : piece)
  let at = 0
  for (const match of line.matchAll(MARKS)) {
    const [all, code, strong, label, href, bare] = match
    add({ text: line.slice(at, match.index) })
    if (code) add({ text: code, code: true })
    else if (strong) found.push(...pieces(strong, true))
    else add({ text: label || href || bare!, href: href ?? bare })
    at = match.index + all.length
  }
  add({ text: line.slice(at) })
  return found
}

/** A reply written in Markdown, line by line for an email: bold, code and links; everything else as typed. */
export function replyLines(markdown: string): ReplyPiece[][] {
  return markdown.split('\n').map((line) => pieces(line))
}
