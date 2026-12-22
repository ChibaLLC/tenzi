import type { ImportData } from '~/utils/import/read'

/**
 * Sends what `readImport` read to the server, a few rows at a time (rfcs/0010-importer.md). It can stop anywhere: rows
 * that are there already are skipped, so starting again goes on where it stopped.
 */
export function useDataImport() {
  const running = ref(false)
  const kind = ref<ImportKind>('people')
  const none = (): ImportCounts => ({ people: 0, tickets: 0, comments: 0, files: 0 })
  /** Rows gone through, and rows that were new. */
  const done = ref(none())
  const added = ref(none())
  const error = ref('')
  /** Files the server couldn't take (too large for it, or refused), with why. The import goes on without them. */
  const skipped = ref<string[]>([])
  let stopping = false

  /** Tries again when the connection or the server hiccups, for about a minute. */
  async function send<T>(path: string, body: Record<string, unknown> | FormData): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await $fetch<T>(`/api/settings/import${path}`, { method: 'POST', body, retry: 0 })
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode ?? 0
        if (stopping || attempt === 5 || (status >= 400 && status < 500 && status !== 409 && status !== 429)) throw e
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt))
      }
    }
  }

  async function each<T>(which: ImportKind, batches: Iterable<T[]>, add: (batch: T[]) => Promise<number>) {
    kind.value = which
    for (const batch of batches) {
      if (stopping) return
      added.value[which] += await add(batch)
      done.value[which] += batch.length
    }
  }

  async function run(source: string, data: ImportData) {
    running.value = true
    stopping = false
    error.value = ''
    done.value = none()
    added.value = none()
    skipped.value = []
    const step = (name: 'started' | 'finished', counts: ImportCounts) =>
      send('', { source, format: data.format, step: name, counts })
    try {
      await step('started', countsOf(data))
      // The server's account of each person, for the rows that mention them.
      const accounts = new Map<string, string>()
      const account = (key: string | null) => (key && accounts.get(key)) || null
      await each('people', batchesOf(data.people, IMPORT_LIMITS.people), async (people) => {
        const answer = await send<{ ids: Record<string, string>; created: number }>('/people', { source, people })
        for (const [key, id] of Object.entries(answer.ids)) accounts.set(key, id)
        return answer.created
      })
      await each('tickets', batchesOf(data.tickets), async (batch) => {
        const tickets = batch.map((t) => ({ ...t, requester: account(t.requester), assignee: account(t.assignee) }))
        return (await send<{ created: number }>('/tickets', { source, tickets })).created
      })
      await each('comments', batchesOf(data.comments), async (batch) => {
        const comments = batch.map((c) => ({ ...c, author: account(c.author) }))
        return (await send<{ created: number }>('/comments', { source, comments })).created
      })
      // Files sent before (going on with an import) aren't read or sent again.
      const here = new Set<string>()
      for (const batch of batchesOf(data.files, IMPORT_LIMITS.knownFiles)) {
        if (stopping) break
        const answer = await send<{ keys: string[] }>('/known', { source, keys: batch.map((f) => f.key) })
        for (const key of answer.keys) here.add(key)
      }
      await each('files', batchesOf(data.files, 1), async ([file]) => {
        if (here.has(file!.key)) return 0
        const form = new FormData()
        const fields = {
          source,
          key: file!.key,
          ticket: file!.ticket,
          comment: file!.comment,
          uploader: account(file!.uploader),
          createdAt: file!.createdAt,
        }
        for (const [name, value] of Object.entries(fields)) if (value !== null) form.set(name, String(value))
        form.set('files', new File([await file!.read()], file!.name, { type: file!.type }))
        try {
          return (await send<{ created: boolean }>('/file', form)).created ? 1 : 0
        } catch (e) {
          // One file the server won't take (too large for a proxy, a type it refuses) doesn't hold up the rest.
          const status = (e as { statusCode?: number }).statusCode ?? 0
          if (stopping || (status !== 400 && status !== 413 && status !== 415)) throw e
          skipped.value.push(`${file!.name}: ${errorMessage(e, 'the server didn’t take it')}`)
          return 0
        }
      })
      if (!stopping) await step('finished', added.value)
      return !stopping
    } catch (e) {
      error.value = errorMessage(e, 'The import stopped')
      return false
    } finally {
      running.value = false
    }
  }

  return { running, kind, done, added, error, skipped, run, stop: () => void (stopping = true) }
}

export const countsOf = (data: ImportData): ImportCounts => ({
  people: data.people.length,
  tickets: data.tickets.length,
  comments: data.comments.length,
  files: data.files.length,
})

/** At most `size` rows and a limited amount of text per request. */
function* batchesOf<T extends object>(rows: T[], size: number = IMPORT_LIMITS.rows) {
  let batch: T[] = []
  let text = 0
  for (const row of rows) {
    const length = 'body' in row ? String(row.body).length : 0
    if (batch.length === size || (batch.length && text + length > IMPORT_LIMITS.batchText)) {
      yield batch
      batch = []
      text = 0
    }
    batch.push(row)
    text += length
  }
  if (batch.length) yield batch
}
