/** The knowledge base's list of articles, shared by its page and kept up to date with what teammates do. */
export function useArticles() {
  const items = useState<ArticleItem[]>('articles', () => [])
  const status = useState<'idle' | 'pending' | 'success' | 'error'>('articles-status', () => 'idle')
  // Forwards the visitor's cookies during SSR.
  const request = useRequestFetch()

  async function refresh() {
    if (status.value !== 'success') status.value = 'pending'
    try {
      items.value = await request<ArticleItem[]>('/api/articles')
      status.value = 'success'
    } catch {
      status.value = 'error'
    }
  }

  async function create(parentId: number | null) {
    const article = await $fetch<ArticleDTO>('/api/articles', { method: 'POST', body: { parentId } })
    await refresh()
    return article
  }

  async function move(id: number, parentId: number | null, index: number) {
    const before = items.value
    try {
      items.value = await $fetch<ArticleItem[]>(`/api/articles/${id}/move`, {
        method: 'POST',
        body: { parentId, index },
      })
    } catch (error) {
      items.value = [...before]
      throw error
    }
  }

  return { items, status, refresh, create, move, tree: computed(() => articleTree(items.value)) }
}

/** Which articles are folded out in the list, for this visit. */
export function useOpenArticles() {
  return useState<number[]>('articles-open', () => [])
}

/** Articles deleted from this tab: leaving one of them has nothing left to save. */
export function useDeletedArticles() {
  return useState<number[]>('articles-deleted', () => [])
}
