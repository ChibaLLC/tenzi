import { z } from 'zod'

const day = z.iso.date().optional().catch(undefined)
export const ticketFiltersSchema = z.object({
  status: z
    .enum([...TICKET_STATUSES, 'active', 'all'])
    .optional()
    .catch(undefined),
  q: z.string().trim().max(200).optional().catch(undefined),
  from: day,
  to: day,
  assignee: z.string().max(64).optional().catch(undefined),
  label: z.coerce.number().int().positive().optional().catch(undefined),
  visibility: z.enum(TICKET_VISIBILITIES).optional().catch(undefined),
  scope: z.enum(['mine', 'public']).optional().catch(undefined),
  mine: z.enum(['true', 'false']).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).catch(1).default(1),
})
export type TicketFilters = z.output<typeof ticketFiltersSchema>
export const TICKET_PAGE_SIZE = 20

export function ticketListQueryParams(filters: TicketFilters) {
  return Object.fromEntries(
    Object.entries(filters)
      .filter(([key, value]) => value !== undefined && value !== '' && !(key === 'page' && value === 1))
      .map(([key, value]) => [key, String(value)]),
  )
}

export function ticketListRequest(filters: TicketFilters, internal: boolean) {
  return {
    ...filters,
    status: filters.status === 'all' ? undefined : (filters.status ?? (internal ? 'active' : undefined)),
    pageSize: TICKET_PAGE_SIZE,
  }
}

/** Remember the last list entry until Back. The URL alone controls which tickets are listed. */
export function useTicketListReturn() {
  const { user } = useUserSession()
  const owner = computed(() => `${user.value?.id}:${user.value?.role}`)
  const state = useState<{ owner: string; query: string; top: number; id: number } | null>(
    'ticket-list-return',
    () => null,
  )
  return { state, owner }
}
