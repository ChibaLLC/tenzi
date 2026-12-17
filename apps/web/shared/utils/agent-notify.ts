// Validation, access rules and limits for agent-to-user notifications (`POST /api/v1/notifications`, MCP `notify_user`).
// Pure: no auto-imports and no database, so tests/agent-notify.test.ts can load it directly.
import { z } from 'zod'
import { INTERNAL_ROLES, STAFF_ROLES } from './constants'

export const AGENT_NOTIFY_URGENCIES = ['normal', 'urgent'] as const
export type AgentNotifyUrgency = (typeof AGENT_NOTIFY_URGENCIES)[number]

export type AgentNotifyChannel = 'in_app' | 'webpush' | 'app' | 'email' | 'telegram' | 'ntfy'

export interface AgentNotifyResult {
  ok: true
  userId: string
  urgency: AgentNotifyUrgency
  channels: AgentNotifyChannel[]
  /** Present for `urgent` notifications: the page id, so it can be linked or tracked in Paging. */
  pageId?: string
  /** Personal paging channels held until the recipient's quiet hours end. */
  heldChannels?: AgentNotifyChannel[]
}

const MINUTE = 60_000

/**
 * Per-token and per-recipient caps so a looping agent can't flood someone. Urgent notifications are capped tighter
 * because they wake people on personal paging channels.
 */
export const AGENT_NOTIFY_LIMITS = {
  normal: {
    token: { limit: 20, windowMs: 10 * MINUTE },
    target: { limit: 30, windowMs: 10 * MINUTE },
  },
  urgent: {
    token: { limit: 5, windowMs: 10 * MINUTE },
    target: { limit: 5, windowMs: 10 * MINUTE },
  },
} as const

/**
 * Accepts only in-app relative paths starting with a single `/`: rejects protocol-relative (`//evil.com`), schemes
 * (`https:`, `javascript:`, `data:`), backslashes (`/\evil.com`) and ASCII control characters.
 */
export function isSafeRelativeLink(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) return false
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return false
  }
  if (/:\/\//.test(value)) return false
  const pathPart = value.split(/[?#]/)[0] ?? ''
  if (/[a-z][a-z0-9+.-]*:/i.test(pathPart)) return false
  try {
    const parsed = new URL(value, 'https://tenzi.invalid')
    return parsed.origin === 'https://tenzi.invalid' && parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export const agentNotifyBody = z.object({
  userId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Target user ID. Defaults to the authenticated token owner when omitted.'),
  message: z
    .string()
    .trim()
    .min(1, 'Message is required')
    .max(500, 'Message must be 500 characters or fewer')
    .describe('Notification message shown to the user'),
  title: z
    .string()
    .trim()
    .min(1)
    .max(120, 'Title must be 120 characters or fewer')
    .optional()
    .describe('Optional short headline used for push summaries and urgent page titles'),
  link: z
    .string()
    .trim()
    .max(500, 'Link must be 500 characters or fewer')
    .refine(isSafeRelativeLink, 'Link must be a relative in-app path starting with /')
    .optional()
    .describe('Optional relative in-app path (e.g. /tickets/42 or /projects/WEB/12)'),
  urgency: z
    .enum(AGENT_NOTIFY_URGENCIES)
    .default('normal')
    .describe(
      'normal: in-app, push and email per user preferences. urgent: page a team member on personal paging channels',
    ),
})

export type AgentNotifyInput = z.output<typeof agentNotifyBody>

export interface AgentNotifyCaller {
  id: string
  role: string
  isGuest: boolean
}

export type AgentNotifyAccessVerdict =
  { ok: true; targetUserId: string } | { ok: false; status: 403; code: string; message: string }

/**
 * Enforces who a caller may notify and at what urgency:
 *  - External users and guests may only notify themselves, and may never trigger `urgent` paging.
 *  - Viewers may only notify themselves.
 *  - Admins and members may notify themselves or any active team member.
 */
export function checkAgentNotifyAccess(
  caller: AgentNotifyCaller,
  input: Pick<AgentNotifyInput, 'userId' | 'urgency'>,
): AgentNotifyAccessVerdict {
  const targetUserId = input.userId ?? caller.id
  const callerIsInternal = !caller.isGuest && (INTERNAL_ROLES as readonly string[]).includes(caller.role)
  const callerIsStaff = !caller.isGuest && (STAFF_ROLES as readonly string[]).includes(caller.role)

  if (!callerIsInternal) {
    if (targetUserId !== caller.id) {
      return { ok: false, status: 403, code: 'forbidden', message: 'You can only send notifications to yourself' }
    }
    if (input.urgency === 'urgent') {
      return {
        ok: false,
        status: 403,
        code: 'forbidden',
        message: 'Urgent paging notifications are only available to the team',
      }
    }
    return { ok: true, targetUserId }
  }

  if (!callerIsStaff && targetUserId !== caller.id) {
    return { ok: false, status: 403, code: 'forbidden', message: 'Viewers can only send notifications to themselves' }
  }

  return { ok: true, targetUserId }
}
