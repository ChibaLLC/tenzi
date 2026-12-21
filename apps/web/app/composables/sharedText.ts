import { simpleDiffStringWithCursor } from 'lib0/diff'
import * as Y from 'yjs'

/**
 * A text field on a shared text: the title of an article, or an article edited as plain Markdown. What others write
 * doesn't move the cursor, and undoing only undoes what was written here.
 */
export function useSharedText(text: () => Y.Text | null, field: () => HTMLTextAreaElement | null | undefined) {
  const value = ref('')
  const here = Symbol('here')
  let shared: Y.Text | null = null
  let undo: Y.UndoManager | null = null

  function changed(event: Y.YTextEvent) {
    if (event.transaction.origin === here) return
    const area = field()
    // Undoing puts the cursor where something changed; others leave it at the same words.
    const places = area && [area.selectionStart, area.selectionEnd]
    let at = 0
    for (const { retain, insert, delete: gone } of event.delta) {
      if (retain) at += retain
      if (typeof insert === 'string') {
        if (places)
          for (const i of [0, 1])
            if (places[i]! > at || (undo === event.transaction.origin && places[i] === at)) places[i]! += insert.length
        at += insert.length
      }
      if (gone && places) for (const i of [0, 1]) if (places[i]! > at) places[i] = Math.max(at, places[i]! - gone)
    }
    value.value = shared!.toString()
    if (places) nextTick(() => document.activeElement === area && area.setSelectionRange(places[0]!, places[1]!))
  }
  function release() {
    shared?.unobserve(changed)
    undo?.destroy()
  }
  watch(
    text,
    (next) => {
      release()
      shared = next
      undo = next && new Y.UndoManager(next, { trackedOrigins: new Set([here]) })
      next?.observe(changed)
      value.value = next?.toString() ?? ''
    },
    { immediate: true },
  )
  onScopeDispose(release)

  function write(next: string) {
    if (!shared) return
    const now = shared.toString()
    const { index, remove, insert } = simpleDiffStringWithCursor(now, next, field()?.selectionStart ?? next.length)
    shared.doc?.transact(() => {
      if (remove) shared!.delete(index, remove)
      if (insert) shared!.insert(index, insert)
    }, here)
    value.value = next
  }
  function onKeydown(event: KeyboardEvent) {
    const key = event.key.toLowerCase()
    if (!shared || !(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && key !== 'y')) return
    event.preventDefault()
    if (key === 'y' || event.shiftKey) undo?.redo()
    else undo?.undo()
  }
  return { value, write, onKeydown }
}
