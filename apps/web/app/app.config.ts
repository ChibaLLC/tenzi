export default defineAppConfig({
  ui: {
    colors: {
      primary: 'cobalt',
      neutral: 'zinc',
    },
    // The look (assets/css/main.css): borders rather than rings, quiet headers, dense rows.
    card: {
      slots: { root: 'rounded-xl' },
      variants: {
        variant: {
          outline: { root: 'bg-panel ring-0 border border-default divide-y divide-default' },
          subtle: { root: 'bg-panel ring-0 border border-default divide-y divide-default' },
        },
      },
    },
    table: {
      slots: {
        root: 'panel',
        thead: '',
        th: 'py-2 text-xs font-medium text-muted',
        td: 'py-2.5 text-sm',
        separator: 'bg-(--ui-border)',
      },
    },
    // Warnings use the pale yellow of a note, not brown on beige.
    alert: {
      slots: { root: 'rounded-xl' },
      compoundVariants: [{ color: 'warning', variant: 'subtle', class: { root: 'bg-note text-highlighted ring-note-line', icon: 'text-highlighted', description: 'text-default opacity-100' } }],
    },
    modal: { slots: { content: 'rounded-xl ring-default shadow-float' } },
    // Empty states: a dashed outline, so "nothing here" doesn't look like a card with content.
    empty: { variants: { variant: { outline: { root: 'rounded-xl bg-default ring-0 border border-dashed border-default' } } } },
    dropdownMenu: { slots: { content: 'shadow-float' } },
    popover: { slots: { content: 'shadow-float' } },
    // Sideways only: `overflow-x: auto` alone would also scroll up and down by a pixel.
    dashboardToolbar: { slots: { root: 'overflow-y-hidden' } },
    dashboardSidebar: { slots: { header: 'h-16' } },
    dashboardNavbar: { slots: { title: 'text-lg font-extrabold tracking-[-0.03em]' } },
    navigationMenu: {
      slots: { link: 'py-1.5 text-[13.5px]', linkLeadingIcon: 'size-4' },
    },

    // Markdown in descriptions and comments (<MDC>): Nuxt UI's prose is sized for documentation pages, so tighten it
    // to read like a comment thread.
    prose: {
      p: { base: 'my-2 leading-6' },
      ul: { base: 'my-2 ps-5' },
      ol: { base: 'my-2 ps-5' },
      // Checklist items (- [ ] …) show their checkbox instead of a bullet.
      li: { base: 'my-0.5 ps-1 leading-6 has-[>input]:list-none [&>input]:me-1.5 [&>ol]:my-0 [&>ul]:my-0' },
      h1: { slots: { base: 'mt-4 mb-2 text-lg font-semibold' } },
      h2: { slots: { base: 'mt-4 mb-2 text-base font-semibold' } },
      h3: { slots: { base: 'mt-3 mb-1.5 text-sm font-semibold' } },
      h4: { slots: { base: 'mt-3 mb-1.5 text-sm font-semibold' } },
      blockquote: { base: 'my-2 not-italic text-muted' },
      hr: { base: 'my-4' },
      pre: { slots: { root: 'my-2' } },
      table: { slots: { root: 'my-2' } },
    },
  },
})
