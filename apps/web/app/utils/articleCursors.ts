import { Extension } from '@tiptap/core'
import { yCursorPlugin } from '@tiptap/y-tiptap'
import type { Awareness } from 'y-protocols/awareness'

/** Where teammates are writing: a thin line with their name. One quiet colour for all, because the name tells who. */
export function articleCursors(awareness: Awareness) {
  return Extension.create({
    name: 'articleCursors',
    addProseMirrorPlugins() {
      return [
        yCursorPlugin(awareness, {
          cursorBuilder(user) {
            const cursor = document.createElement('span')
            cursor.className = 'article-cursor relative -mx-px border-x border-inverted pointer-events-none select-none'
            const name = document.createElement('span')
            name.className =
              'absolute bottom-full left-0 z-10 max-w-40 truncate rounded-sm bg-inverted px-1 text-xs font-medium leading-5 text-inverted whitespace-nowrap not-italic'
            name.textContent = user?.name ?? 'Someone'
            cursor.append('\u2060', name, '\u2060')
            return cursor
          },
          selectionBuilder: () => ({ class: 'bg-inverted/10' }),
        }),
      ]
    },
  })
}
