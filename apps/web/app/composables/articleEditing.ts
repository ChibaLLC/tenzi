import { useDebounceFn } from '@vueuse/core'

/** The newer version, when an answer says somebody else changed the article. */
function changedArticle(error: unknown): ArticleDTO | null {
  const data = (error as { data?: { data?: { code?: string; article?: ArticleDTO } } } | null)?.data?.data
  return data?.code === 'article_changed' ? (data.article ?? null) : null
}

/**
 * One open article: loads it, and saves what is written about a second after the last key. People who write are in the
 * article together (`live`, app/utils/articleLive.ts). Where that can't connect, this saves by itself, and never writes
 * over somebody else's version: `theirs` holds it until the person chooses.
 */
export function useArticleEditing(id: number, editable: () => boolean, markdown: () => string | undefined) {
  const { user } = useUserSession()
  const { items, refresh: refreshList } = useArticles()
  const { data: article, error, status, refresh, ...request } = useFetch<ArticleDTO>(`/api/articles/${id}`)

  const title = ref('')
  const body = ref('')
  const theirs = shallowRef<ArticleDTO | null>(null)
  const saving = ref(false)
  const failed = ref('')
  const live = shallowRef<ArticleLive | null>(null)
  /** Set when others are in the text too. Null while connecting and where it saves by itself. */
  const together = computed(() =>
    live.value && !['connecting', 'alone'].includes(live.value.state.status) ? live.value : null,
  )
  const dirty = computed(() => {
    if (together.value) return !together.value.state.saved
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
    if (together.value) return together.value.whenSaved()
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
    if (!together.value && dirty.value) saveSoon()
  })

  /** Puts what was written here in an article of its own, and shows the other version in this one. */
  async function keepBoth() {
    const other = theirs.value
    if (!other) return null
    const shared = together.value
    if (shared) {
      title.value = shared.doc.getText('title').toString()
      body.value = markdown() ?? body.value
    }
    const name = (title.value.trim() || 'Untitled').slice(0, ARTICLE_TITLE_MAX - 20)
    const copy = await $fetch<ArticleDTO>('/api/articles', {
      method: 'POST',
      body: { parentId: other.parentId, title: `${name} (my version)`, body: body.value },
    })
    useTheirs()
    await refreshList()
    return copy
  }
  function useTheirs() {
    if (theirs.value) take(theirs.value)
    together.value?.useTheirs()
  }

  // --- Together ------------------------------------------------------------------------------------------------------

  const base = useRuntimeConfig().app.baseURL
  const { transport } = useRealtime()
  onMounted(() => {
    watch(
      () => editable() && !!article.value,
      (write) => {
        live.value?.close()
        // WebSockets don't get through here (useRealtime found out), so there is no need to wait for one.
        const blocked = transport.value === 'sse' || transport.value === 'poll'
        live.value =
          write && !blocked ? new ArticleLive(id, user.value?.id, (path) => transportUrl(path, base, true)) : null
      },
      { immediate: true },
    )
  })
  onScopeDispose(() => live.value?.close())
  /** The latest stored version, for what stands around the text: whether it is published, and its address. */
  async function latest() {
    return $fetch<ArticleDTO>(`/api/articles/${id}`).catch(() => null)
  }
  const refreshSoon = useDebounceFn(async () => {
    const now = await latest()
    if (now && together.value) article.value = now
  }, 300)
  watch(
    () => together.value?.state.revision,
    (revision) => {
      if (revision && revision !== article.value?.revision) refreshSoon()
    },
  )
  watch(
    () => together.value?.state.conflict,
    async (conflict) => {
      if (conflict) theirs.value = (await latest()) ?? article.value ?? null
    },
  )

  /** Answers whether it happened: not when a teammate changed the article first. */
  async function publish(published: boolean) {
    if (published && !(await save())) return false
    if (together.value) return publishTogether(published)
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

  /** The latest text, which everybody here sees. Somebody may save once more while it is on its way. */
  async function publishTogether(published: boolean) {
    let revision = Math.max(together.value!.state.revision, article.value!.revision)
    for (let tries = 1; ; tries++) {
      try {
        article.value = await $fetch<ArticleDTO>(`/api/articles/${id}/publish`, {
          method: 'POST',
          body: { published, revision },
        })
        await refreshList()
        return true
      } catch (e) {
        const newer = changedArticle(e)
        if (!newer || tries === 5) throw e
        revision = newer.revision
      }
    }
  }

  // A teammate saved: show it, unless something here isn't saved yet (saving then finds the difference).
  onRealtime('article.updated', async (change) => {
    if (change.id !== id || !change.revision || !article.value) return
    if (together.value) return void refreshSoon()
    if (dirty.value || saving.value) return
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
    useTheirs,
    live: together,
    connecting: computed(() => live.value?.state.status === 'connecting'),
    save,
    keepBoth,
    publish,
  }
}
