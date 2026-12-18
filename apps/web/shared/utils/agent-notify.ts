// Validation, access rules and limits for agent-to-user notifications (`POST /api/v1/notifications`, MCP `notify_user`)
// and interactive agent prompts (selectable options delivered in-app, Telegram, and signed links).
// Pure: no auto-imports and no database, so tests/agent-notify.test.ts and tests/agent-prompts.test.ts can load it directly.
import { z } from 'zod'
import { INTERNAL_ROLES, STAFF_ROLES } from './constants'

export const AGENT_NOTIFY_URGENCIES = ['normal', 'urgent'] as const
export type AgentNotifyUrgency = (typeof AGENT_NOTIFY_URGENCIES)[number]

export type AgentNotifyChannel = 'in_app' | 'webpush' | 'app' | 'email' | 'telegram' | 'ntfy'

export const AGENT_PROMPT_OPTION_STYLES = ['primary', 'neutral', 'danger'] as const
export type AgentPromptOptionStyle = (typeof AGENT_PROMPT_OPTION_STYLES)[number]

export const AGENT_PROMPT_VIAS = ['in_app', 'telegram', 'link'] as const
export type AgentPromptVia = (typeof AGENT_PROMPT_VIAS)[number]

export type AgentPromptStatus = 'pending' | 'answered' | 'expired'

export const AGENT_PROMPT_ID_RE = /^[0-9a-z]{26}$/
export const AGENT_PROMPT_OPTION_ID_RE = /^[a-z0-9_-]{1,16}$/
export const AGENT_PROMPT_DEFAULT_EXPIRES_SEC = 86_400

export interface AgentPromptOption {
  id: string
  label: string
  style?: AgentPromptOptionStyle
}

export interface AgentPromptResponseDTO {
  id: string
  status: AgentPromptStatus
  options: AgentPromptOption[]
  selectedOptionId: string | null
  selectedLabel: string | null
  respondedVia: AgentPromptVia | null
  respondedAt: string | null
  expiresAt: string
}

export interface AgentNotifyResult {
  ok: true
  userId: string
  urgency: AgentNotifyUrgency
  channels: AgentNotifyChannel[]
  /** Present for `urgent` notifications: the page id, so it can be linked or tracked in Paging. */
  pageId?: string
  /** Personal paging channels held until the recipient's quiet hours end. */
  heldChannels?: AgentNotifyChannel[]
  /** Present when `options` were attached: the prompt id and ISO expiry timestamp. */
  promptId?: string
  expiresAt?: string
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

export const agentPromptOptionSchema = z.object({
  id: z
    .string()
    .regex(AGENT_PROMPT_OPTION_ID_RE, 'Option id must be 1–16 lowercase letters, digits, hyphens or underscores')
    .describe('Stable option identifier (1–16 chars: a-z, 0-9, _, -)'),
  label: z
    .string()
    .trim()
    .min(1, 'Option label is required')
    .max(40, 'Option label must be 40 characters or fewer')
    .describe('Button label shown to the user (1–40 chars)'),
  style: z
    .enum(AGENT_PROMPT_OPTION_STYLES)
    .optional()
    .describe('Visual emphasis: primary, neutral (default), or danger'),
})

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
  options: z
    .array(agentPromptOptionSchema)
    .min(2, 'Provide between 2 and 5 options')
    .max(5, 'Provide between 2 and 5 options')
    .refine((list) => new Set(list.map((o) => o.id)).size === list.length, 'Option ids must be unique')
    .optional()
    .describe('Optional 2–5 selectable options; returns promptId and delivers the user’s choice back in real time'),
  expiresInSec: z
    .number()
    .int()
    .min(60, 'Expiry must be at least 60 seconds')
    .max(604_800, 'Expiry must be 7 days (604800s) or fewer')
    .optional()
    .describe('How long interactive options stay valid in seconds (60–604800, default 86400)'),
})

export type AgentNotifyInput = z.output<typeof agentNotifyBody>

export const agentPromptIdParams = z.object({
  id: z.string().regex(AGENT_PROMPT_ID_RE, 'Invalid prompt id'),
})

export const agentPromptRespondBody = z.object({
  optionId: z.string().regex(AGENT_PROMPT_OPTION_ID_RE, 'Invalid option id'),
})

/** Telegram callback_data for an interactive prompt button: `ap:<26-char id>:<1-16-char optionId>` (<= 46 bytes). */
export function agentPromptButtonData(promptId: string, optionId: string) {
  return `ap:${promptId}:${optionId}`
}

export function readAgentPromptButtonData(
  data: string | undefined | null,
): { promptId: string; optionId: string } | null {
  const m = /^ap:([0-9a-z]{26}):([a-z0-9_-]{1,16})$/.exec(data ?? '')
  return m ? { promptId: m[1]!, optionId: m[2]! } : null
}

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
