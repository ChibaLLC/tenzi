import { computed, ref, shallowRef, watch } from 'vue'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

/**
 * The saving of an open article (app/composables/articleEditing.ts), with Nuxt's auto-imports stood in for and a
 * server that answers slowly.
 */
interface Row {
  id: number
  parentId: number | null
  title: string
  body: string
  revision: number
  published: boolean
  changed: boolean
  updatedByName: string | null
}
let row: Row
let sent: { title: string; body: string; revision: number }[]

beforeAll(() => {
  Object.assign(globalThis, {
    ref,
    computed,
    shallowRef,
    watch,
    ARTICLE_TITLE_MAX: 200,
    useUserSession: () => ({ user: ref({ id: 'me' }) }),
    useArticles: () => ({ items: ref([]), refresh: async () => {} }),
    onRealtime: () => {},
    // No WebSocket, so it isn't written together: this tab saves by itself.
    useRuntimeConfig: () => ({ app: { baseURL: '/' } }),
    useRealtime: () => ({ transport: ref('sse') }),
    onMounted: () => {},
    onScopeDispose: () => {},
    errorMessage: (error: unknown) => String(error),
    useFetch: () => {
      const request = { data: ref({ ...row }), error: ref(null), status: ref('success'), refresh: async () => {} }
      return Object.assign(Promise.resolve(request), request)
    },
    // The server: reads the article, waits for the database, then writes only over the version named.
    $fetch: async (_url: string, options: { body: { title: string; body: string; revision: number } }) => {
      const input = options.body
      sent.push(input)
      await new Promise((resolve) => setTimeout(resolve, 750))
      const read = { ...row }
      await new Promise((resolve) => setTimeout(resolve, 5))
      if (read.title === input.title && read.body === input.body) return read
      if (row.revision !== input.revision) throw { data: { data: { code: 'article_changed', article: { ...row } } } }
      row = { ...row, title: input.title, body: input.body, revision: input.revision + 1 }
      const saved = { ...row }
      await new Promise((resolve) => setTimeout(resolve, 750))
      return saved
    },
  })
})
afterEach(() => vi.useRealTimers())

it('saves one version at a time, so a slow save never looks like a teammate’s change', async () => {
  vi.useFakeTimers()
  row = {
    id: 1,
    parentId: null,
    title: 'T',
    body: '',
    revision: 1,
    published: false,
    changed: false,
    updatedByName: 'Me',
  }
  sent = []
  const { useArticleEditing } = await import('../../app/composables/articleEditing')
  const editing = useArticleEditing(
    1,
    () => true,
    () => undefined,
  )
  await editing.loaded()

  editing.body.value = 'Hello'
  // The first save takes a second and a half: more is written meanwhile, and its own save is due before the first ends.
  await vi.advanceTimersByTimeAsync(1100)
  editing.body.value = 'Hello world'
  await vi.advanceTimersByTimeAsync(10_000)

  expect(editing.theirs.value).toBeNull()
  expect(editing.failed.value).toBe('')
  expect(row.body).toBe('Hello world')
  expect(sent.map((save) => save.revision)).toEqual([1, 2])
})
