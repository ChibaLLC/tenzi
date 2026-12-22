/** How API scopes are shown: as areas with Read and Change (tokens, the OAuth consent page, apps). */
export interface ScopeGroup {
  label: string
  read: ApiScope | null
  write: ApiScope | null
  writeLabel?: string
}

export const SCOPE_GROUPS: readonly ScopeGroup[] = [
  { label: 'Tickets', read: 'tickets:read', write: 'tickets:write' },
  { label: 'Internal notes', read: 'notes:read', write: 'notes:write' },
  { label: 'Support chats', read: 'conversations:read', write: 'conversations:write' },
  { label: 'Projects', read: 'projects:read', write: null },
  { label: 'Tasks', read: 'tasks:read', write: 'tasks:write' },
  { label: 'Reports', read: 'reports:read', write: null },
  { label: 'Knowledge base articles', read: 'articles:read', write: 'articles:write', writeLabel: 'Draft' },
  { label: 'People (names and email addresses)', read: 'people:read', write: null },
  { label: 'Notifications', read: 'notifications:read', write: 'notifications:write', writeLabel: 'Send' },
]

/** "Read tickets", "Change tasks", "Send notifications"… */
export function scopeLabel(scope: string) {
  if (scope === NATIVE_APP.scope) return 'Everything you can do (the desktop and mobile app)'
  const group = SCOPE_GROUPS.find((g) => g.read === scope || g.write === scope)
  if (!group) return scope
  const area = group.label.replace(/ \(.*\)$/, '').toLowerCase()
  if (group.read === scope) return `Read ${area}`
  return `${group.writeLabel ?? 'Change'} ${area}`
}
