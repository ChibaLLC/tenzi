const FENCE = /^ {0,3}(`{3,}|~{3,})/
const ITEM = /^( *)([-+*]|\d{1,9}[.)])( +|$)(?:\[([ xX])\] +(?=\S))?/
/** The line under a table's header: `| :--- | ---: |`. */
const DELIMITER = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/
/** What ends a table without an empty line: a heading, a quote, a list, code or a rule. */
const BLOCK = /^ {0,3}(?:#{1,6} |>|[-+*] |\d{1,9}[.)] |`{3}|~{3}|(?:-{3,}|\*{3,}|_{3,}) *$)/

const letters = (text: string) => text.replace(/&(?:[a-z]+|#\d+);/gi, ' ').replace(/[^\p{L}\p{N}]+/gu, '')

/** The cells of a table's row. `\|` is a pipe in the text. */
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/(^|[^\\])\|$/, '$1')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())

/**
 * What a text is made of besides its words: every list item with its depth, its kind and its tick, and every table with
 * its cells and the alignment of its columns. Code stays out of it: it is only text.
 */
function structure(text: string) {
  const lines = text.split('\n').map((line) => line.replace(/^(?: {0,3}> ?)+/, '').replace(/\t/g, '    '))
  const found: string[] = []
  /** Where the text of each open list item starts. */
  let open: number[] = []
  let fence = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const indent = line.search(/\S/)
    if (indent < 0) continue
    const inside = line.slice(Math.min(indent, open.findLast((start) => start <= indent) ?? 0))
    const mark = FENCE.exec(inside)?.[1]
    if (fence) {
      if (mark?.startsWith(fence) && inside.trim() === mark) fence = ''
      continue
    }
    if (mark) {
      fence = mark
      continue
    }
    const item = ITEM.exec(line)
    const start = open.findLast((at) => at <= indent) ?? 0
    if (item && indent - start < 4) {
      open = open.filter((at) => at <= indent)
      const kind = /\d/.test(item[2]!) ? '1' : '-'
      found.push(`${open.length}${kind}${item[4] ? `[${item[4].toLowerCase()}]` : ''}`)
      open.push(indent + item[2]!.length + (item[3]!.length > 4 ? 1 : item[3]!.length || 1))
      continue
    }
    // Text at the edge after an empty line ends the lists.
    if (!lines[i - 1]?.trim()) open = open.filter((at) => at <= indent)

    const next = lines[i + 1] ?? ''
    if (!line.includes('|') || !DELIMITER.test(next)) continue
    const header = cells(line)
    const columns = cells(next)
    if (header.length !== columns.length) continue
    const align = columns.map((cell) => (cell.startsWith(':') ? 'l' : '') + (cell.endsWith(':') ? 'r' : ''))
    const rows = [header]
    for (i += 2; i < lines.length && lines[i]!.trim() && !BLOCK.test(lines[i]!.trimStart()); i++)
      rows.push(cells(lines[i]!))
    i--
    // A short row is filled up, and a long one cut, wherever it is shown.
    found.push(JSON.stringify([align, rows.map((row) => columns.map((_, at) => letters(row[at] ?? '')))]))
  }
  return found.join('\n')
}

/** The text without its code, where anything may be written. */
const withoutCode = (text: string) => text.replace(/^( *)(`{3,}|~{3,})[\s\S]*?^ *\2|(?<!`)`+(?!`)[^`\n]+`+/gm, ' ')
/** An HTML tag or comment, but not an address: `<https://example.com>`. */
const HTML = /<(?:\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|!--)/i

/**
 * Whether `after`, what the editor made of `before`, still says the same. The editor drops or changes what it can't
 * hold, such as HTML and some lists inside each other.
 */
export function keepsText(before: string, after: string) {
  if (HTML.test(withoutCode(before))) return false
  const words = (text: string) =>
    letters(
      text
        // An address by itself comes back as a link to itself, and numbered lists are counted again. Ticks are compared below.
        .replace(/\[([^\]\n]{1,2000})\]\(\1\)/g, '$1')
        .replace(/^[ \t>]*(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, ' '),
    )
  return words(before) === words(after) && structure(before) === structure(after)
}
