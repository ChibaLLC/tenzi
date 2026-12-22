/**
 * Reads a ZIP piece by piece from the file on disk, so an archive of many gigabytes never has to fit in memory. Knows
 * ZIP64, which Tenzi's own exports use when they are large.
 */
export interface ZipEntry {
  name: string
  size: number
  read(): Promise<Blob>
}

const BROKEN = 'This ZIP file is damaged or incomplete'
const END = 0x06054b50
const END64 = 0x06064b50
const LOCATOR64 = 0x07064b50
const ENTRY = 0x02014b50
const LOCAL = 0x04034b50
const MAX32 = 0xffffffff

async function slice(file: Blob, from: number, length: number) {
  if (from < 0 || from + length > file.size) throw new Error(BROKEN)
  return new DataView(await file.slice(from, from + length).arrayBuffer())
}

export async function isZip(file: Blob) {
  if (file.size < 22) return false
  const signature = (await slice(file, 0, 4)).getUint32(0, true)
  return signature === LOCAL || signature === END
}

async function directory(file: Blob) {
  // The end record is last, before a comment of at most 65,535 bytes.
  const tailSize = Math.min(file.size, 22 + 0xffff)
  const tailAt = file.size - tailSize
  const tail = await slice(file, tailAt, tailSize)
  let end = tailSize - 22
  while (end >= 0 && tail.getUint32(end, true) !== END) end--
  if (end < 0) throw new Error(BROKEN)
  const found = {
    count: tail.getUint16(end + 10, true),
    size: tail.getUint32(end + 12, true),
    at: tail.getUint32(end + 16, true),
  }
  if (found.count !== 0xffff && found.size !== MAX32 && found.at !== MAX32) return found
  const locator = await slice(file, tailAt + end - 20, 20)
  if (locator.getUint32(0, true) !== LOCATOR64) return found
  const end64 = await slice(file, Number(locator.getBigUint64(8, true)), 56)
  if (end64.getUint32(0, true) !== END64) throw new Error(BROKEN)
  return {
    count: Number(end64.getBigUint64(32, true)),
    size: Number(end64.getBigUint64(40, true)),
    at: Number(end64.getBigUint64(48, true)),
  }
}

export async function readZip(file: Blob): Promise<Map<string, ZipEntry>> {
  const { count, size, at } = await directory(file)
  const view = await slice(file, at, size)
  const entries = new Map<string, ZipEntry>()
  let p = 0
  for (let i = 0; i < count; i++) {
    if (p + 46 > size || view.getUint32(p, true) !== ENTRY) throw new Error(BROKEN)
    const flags = view.getUint16(p + 8, true)
    const method = view.getUint16(p + 10, true)
    let packed = view.getUint32(p + 20, true)
    let full = view.getUint32(p + 24, true)
    const nameLength = view.getUint16(p + 28, true)
    const extraLength = view.getUint16(p + 30, true)
    let local = view.getUint32(p + 42, true)
    const next = p + 46 + nameLength + extraLength + view.getUint16(p + 32, true)
    if (next > size) throw new Error(BROKEN)
    const name = new TextDecoder().decode(new Uint8Array(view.buffer, p + 46, nameLength)).replaceAll('\\', '/')

    for (let e = p + 46 + nameLength, stop = e + extraLength; e + 4 <= stop;) {
      const length = view.getUint16(e + 2, true)
      if (view.getUint16(e, true) === 1) {
        let f = e + 4
        const big = () => {
          if (f + 8 > e + 4 + length) throw new Error(BROKEN)
          f += 8
          return Number(view.getBigUint64(f - 8, true))
        }
        if (full === MAX32) full = big()
        if (packed === MAX32) packed = big()
        if (local === MAX32) local = big()
      }
      e += 4 + length
    }
    p = next
    if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue
    entries.set(name, {
      name,
      size: full,
      async read() {
        if (flags & 1) throw new Error('This ZIP file has a password. Make one without.')
        const head = await slice(file, local, 30)
        if (head.getUint32(0, true) !== LOCAL) throw new Error(BROKEN)
        const start = local + 30 + head.getUint16(26, true) + head.getUint16(28, true)
        const data = file.slice(start, start + packed)
        if (method === 0) return data
        if (method !== 8) throw new Error(`${name} is compressed in a way this page can’t read`)
        return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob()
      },
    })
  }
  return entries
}
