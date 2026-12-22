/**
 * What somebody typed, or their browser filled in, before the page was ready. Hydrating puts the form's own (empty)
 * values back, so a form that can be used at once starts from this. Call it last, after anything awaited.
 */
export function typedEarly(autocomplete: string, nth = 0) {
  if (!import.meta.client || !useNuxtApp().isHydrating) return ''
  return document.querySelectorAll<HTMLInputElement>(`input[autocomplete="${autocomplete}"]`)[nth]?.value ?? ''
}
