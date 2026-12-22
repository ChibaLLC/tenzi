import { createDecoder, readVarString, readVarUint } from 'lib0/decoding'
import { createEncoder, toUint8Array, writeVarString, writeVarUint } from 'lib0/encoding'
import { z } from 'zod'

const id = z.object({ client: z.number().int().min(0), clock: z.number().int().min(0) })
const place = z.object({
  type: id.nullish(),
  tname: z.string().max(40).nullish(),
  item: id.nullish(),
  assoc: z.number().int().optional(),
})
const cursor = z.object({ anchor: place, head: place }).nullish().catch(null)

/**
 * Where one browser is writing, as `y-protocols/awareness` sends it, with the name of the person the server knows it to
 * be. Whatever else it says is left out. Null when it isn't exactly one place.
 */
export function decodeAwarenessUpdate(update: Uint8Array, person: { id: string; name: string }) {
  try {
    const from = createDecoder(update)
    if (readVarUint(from) !== 1) return null
    const client = readVarUint(from)
    const clock = readVarUint(from)
    const text = readVarString(from)
    if (text.length > 2000) return null
    const state = z.object({ cursor }).nullable().parse(JSON.parse(text))
    const out = createEncoder()
    writeVarUint(out, 1)
    writeVarUint(out, client)
    writeVarUint(out, clock)
    writeVarString(
      out,
      JSON.stringify(state && { cursor: state.cursor ?? null, user: { id: person.id, name: person.name } }),
    )
    return { client, update: toUint8Array(out) }
  } catch {
    return null
  }
}
