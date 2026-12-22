import { useDebounceFn } from '@vueuse/core'

/** The newer version, when an answer says somebody else changed the article. */
function changedArticle(error: unknown): ArticleDTO | null {
  const data = (error as { data?: { data?: { code?: string; article?: ArticleDTO } } } | null)?.data?.data
  return data?.code === 'article_changed' ? (data.article ?? null) : null
}

/**
 * One open article: loads it, saves what is written a second after the last key, and never writes over somebody else's
 * version. When a teammate saved in between, `theirs` holds their version until the person chooses.
 */
export function useArticleEditing(id: number) {
  const { user } = useUserSession()
  const { items, refresh: refreshList } = useArticles()
  const { data: article, error, status, refresh, ...request } = useFetch<ArticleDTO>(`/api/articles/${id}`)

  const title = ref('')
  const body = ref('')
  const theirs = shallowRef<ArticleDTO | null>(null)
  const saving = ref(false)
  const failed = ref('')
  const dirty = computed(() => {
    const saved = article.value
    return !!saved && (title.value.trim() !== saved.title || body.value !== saved.body)
  })

  function take(next: ArticleDTO) {
    article.value = next
    title.value = next.title
    body.value = next.body
    theirs.value = null
    failed.value = ''
  }
  const loaded = async () => {
    await request
    if (article.value) take(article.value)
  }
  async function reload() {
    await refresh()
    if (article.value) take(article.value)
  }

  async function send(revision: number) {
    saving.value = true
    const sent = { title: title.value.trim(), body: body.value }
    try {
      const saved = await $fetch<ArticleDTO>(`/api/articles/${id}`, { method: 'PATCH', body: { ...sent, revision } })
      // The text as it was written here, so the editor never replaces it under the cursor.
      article.value = { ...saved, body: sent.body }
      failed.value = ''
      items.value = items.value.map((item) =>
        item.id === id ? { ...item, title: saved.title, changed: saved.changed } : item,
      )
    } catch (e) {
      const latest = changedArticle(e)
      if (latest) theirs.value = latest
      else failed.value = errorMessage(e, 'Check your connection, then try again.')
    } finally {
      saving.value = false
    }
  }

  let running: Promise<void> | null = null
  /** Saves what isn't saved yet. Answers whether everything is. */
  async function save(): Promise<boolean> {
    // Every caller waits its turn: two saves of the same version at once would look like somebody else's change.
    // oxlint-disable-next-line no-unmodified-loop-condition -- other callers change it while this one waits
    while (running) await running
    if (!dirty.value) return true
    if (theirs.value || !article.value) return false
    running = send(article.value.revision)
    await running
    running = null
    if (failed.value || theirs.value) return false
    // Written while it was being saved.
    return dirty.value ? save() : true
  }
  const saveSoon = useDebounceFn(save, 1000)
  watch([title, body], () => {
    if (dirty.value) saveSoon()
  })

  /** Puts what was written here in an article of its own, and shows the other version in this one. */
  async function keepBoth() {
    const latest = theirs.value
    if (!latest) return null
    const name = (title.value.trim() || 'Untitled').slice(0, ARTICLE_TITLE_MAX - 20)
    const copy = await $fetch<ArticleDTO>('/api/articles', {
      method: 'POST',
      body: { parentId: latest.parentId, title: `${name} (my version)`, body: body.value },
    })
    take(latest)
    await refreshList()
    return copy
  }

  /** Answers whether it happened: not when a teammate changed the article first. */
  async function publish(published: boolean) {
    if (published && !(await save())) return false
    try {
      const saved = await $fetch<ArticleDTO>(`/api/articles/${id}/publish`, {
        method: 'POST',
        body: { published, revision: article.value!.revision },
      })
      article.value = {
        ...saved,
        title: article.value!.title,
        body: article.value!.body,
        revision: article.value!.revision,
      }
      await refreshList()
      return true
    } catch (e) {
      const latest = changedArticle(e)
      if (!latest) throw e
      theirs.value = latest
      return false
    }
  }

  // A teammate saved: show it, unless something here isn't saved yet (saving then finds the difference).
  onRealtime('article.updated', async (change) => {
    if (change.id !== id || !change.revision || !article.value || dirty.value || saving.value) return
    if (change.byId === user.value?.id && change.revision <= article.value.revision) return
    const latest = await $fetch<ArticleDTO>(`/api/articles/${id}`).catch(() => null)
    if (latest && !dirty.value && !saving.value) take(latest)
  })

  return {
    article,
    error,
    status,
    reload,
    loaded,
    title,
    body,
    theirs,
    saving,
    failed,
    dirty,
    take,
    save,
    keepBoth,
    publish,
  }
}
