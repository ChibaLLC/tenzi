/**
 * The importer (rfcs/0010-importer.md): what the browser reads from a file and sends to the server, whatever the file's
 * format. `key` is the row's ID in the file; people are referred to by theirs until the server has answered with ids.
 */
export interface ImportPerson {
  key: string
  name: string
  email: string | null
  /** Worked for the team there. They never get access here (see server/utils/import.ts). */
  team: boolean
  /** Suspended there: comes in suspended. */
  suspended: boolean
  company: string | null
  createdAt: number | null
}
export interface ImportTicket {
  key: string
  title: string
  body: string
  status: TicketStatus
  urgency: TicketUrgency
  requester: string | null
  assignee: string | null
  labels: string[]
  createdAt: number
  updatedAt: number | null
}
export interface ImportComment {
  key: string
  ticket: string
  parent: string | null
  author: string | null
  internal: boolean
  body: string
  createdAt: number
}
export interface ImportFile {
  key: string
  /** One of the two. */
  ticket: string | null
  comment: string | null
  uploader: string | null
  name: string
  type: string
  size: number
  createdAt: number | null
}

export const IMPORT_FORMATS = ['csv', 'zendesk', 'tenzi'] as const
export type ImportFormat = (typeof IMPORT_FORMATS)[number]
export const IMPORT_KINDS = ['people', 'tickets', 'comments', 'files'] as const
export type ImportKind = (typeof IMPORT_KINDS)[number]
export type ImportCounts = Record<ImportKind, number>

export const IMPORT_LIMITS = {
  /** Rows per request. */
  people: 20,
  rows: 40,
  /** Characters of text per request, so a batch stays far below any request limit. */
  batchText: 500_000,
  title: 140,
  body: 100_000,
  labels: 20,
  /** Longer than any email address, which is how CSV files name people. */
  key: 300,
  /** Files asked about at once: which are here already. */
  knownFiles: 200,
  /** The latest date taken: the start of 2100. Anything later is a mistake in the file. */
  latest: 4_102_444_800_000,
} as const
