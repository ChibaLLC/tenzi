/**
 * Which AI features are on, asked once and shared by everything that shows or hides one. Only the team may ask, so
 * nobody else's page does.
 */
export function useAiStatus() {
  const { internal } = useAccess()
  return useFetch<AiStatusDTO>('/api/ai/status', {
    key: 'ai-status',
    default: () => ({ summaries: false, writing: false, triage: false, insights: false, assistant: false }),
    // Only for coming back to a page: turning a feature on asks again (refreshNuxtData in Settings > AI).
    getCachedData: (key, app, { cause }) => (cause === 'initial' ? keepAcrossPages(key, app) : undefined),
    immediate: internal.value,
  })
}
