/** CSV as spreadsheets write it (RFC 4180), separated by commas, semicolons or tabs. */
export interface CsvRow {
  /** In the file, for messages: 1 is the header. */
  line: number
  values: Record<string, string>
}

function separatorOf(text: string) {
  const header = text.slice(0, text.search(/[\r\n]|$/)).replace(/"[^"]*"/g, '')
  const count = (c: string) => header.split(c).length
  return [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0]!
}

/** Column names come out in lower case with `_` for spaces: "Created at" is `created_at`. */
export function parseCsv(text: string): { columns: string[]; rows: CsvRow[] } {
  text = text.replace(/^\uFEFF/, '')
  const separator = separatorOf(text)
  const cellEnd = separator === ',' ? /[,\r\n]/g : separator === ';' ? /[;\r\n]/g : /[\t\r\n]/g
  let columns: string[] = []
  const rows: CsvRow[] = []
  let cells: string[] = []
  let line = 1
  let startedAt = 1
  let i = 0
  const finish = () => {
    if (cells.length > 1 || cells[0]) {
      if (!columns.length)
        columns = cells.map((c) =>
          c
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/g, '_'),
        )
      else rows.push({ line: startedAt, values: Object.fromEntries(columns.map((name, n) => [name, cells[n] ?? ''])) })
    }
    cells = []
  }
  while (i < text.length) {
    let cell = ''
    if (text[i] === '"') {
      // Up to the closing quote; two in a row stand for one.
      let from = i + 1
      for (;;) {
        const quote = text.indexOf('"', from)
        if (quote < 0) throw new Error(`A quote is never closed (line ${line})`)
        cell += text.slice(from, quote)
        if (text[quote + 1] !== '"') {
          i = quote + 1
          break
        }
        cell += '"'
        from = quote + 2
      }
      for (let n = cell.indexOf('\n'); n >= 0; n = cell.indexOf('\n', n + 1)) line++
    }
    cellEnd.lastIndex = i
    const stop = cellEnd.exec(text)?.index ?? text.length
    cells.push(cell + text.slice(i, stop))
    i = stop
    if (text[i] === separator) {
      i++
      if (i === text.length) cells.push('')
      continue
    }
    if (text[i] === '\r') i++
    if (text[i] === '\n') i++
    line++
    finish()
    startedAt = line
  }
  finish()
  return { columns, rows }
}
