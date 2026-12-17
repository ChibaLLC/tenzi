// Pure database & WebCrypto logic for interactive agent prompts (notifications with selectable options).
// No Nitro auto-imports, so tests/agent-prompts.test.ts can exercise real SQLite atomic updates and HMAC links directly.
import { and, eq, gt, isNull } from 'drizzle-orm'
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import { ulid } from 'ulid'
import * as tables from '../../db/schema'
import { constantTimeEqual, toBase64url } from '../two-factor/codes'
import type {
  AgentPromptOption,
  AgentPromptResponseDTO,
  AgentPromptStatus,
  AgentPromptVia,
} from '../../../shared/utils/agent-notify'

const encoder = new TextEncoder()

export type AgentPromptDatabase = BaseSQLiteDatabase<'async', any, any>
export type AgentPromptRow = typeof tables.agentPrompts.$inferSelect

export interface AgentPromptLinkParams {
  promptId: string
  optionId: string
  /** Expiry, seconds since 1970. */
  exp: number
}

async function hmacSha256(key: Uint8Array, message: string) {
  const k = await crypto.subtle.importKey('raw', new Uint8Array(key), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, encoder.encode(message)))
}

/** HMAC-SHA256 signature over a prompt action link (`/ap/<promptId>/<optionId>?e=<exp>&t=<sig>`). */
export async function signAgentPromptLink(key: Uint8Array, p: AgentPromptLinkParams) {
  return toBase64url(await hmacSha256(key, `agent-prompt-link:${p.promptId}:${p.optionId}:${p.exp}`))
}

/** Verifies an agent prompt link signature and expiry in constant time. */
export async function verifyAgentPromptLink(
  key: Uint8Array,
  p: AgentPromptLinkParams,
  signature: string,
  now = Date.now(),
) {
  if (!Number.isInteger(p.exp) || p.exp * 1000 < now) return false
  return constantTimeEqual(signature, await signAgentPromptLink(key, p))
}

export function parsePromptOptions(optionsJson: string): AgentPromptOption[] {
  try {
    const parsed = JSON.parse(optionsJson)
    return Array.isArray(parsed) ? (parsed as AgentPromptOption[]) : []
  } catch {
    return []
  }
}

export function computePromptStatus(
  row: Pick<AgentPromptRow, 'selectedOptionId' | 'expiresAt'>,
  now = Date.now(),
): AgentPromptStatus {
  if (row.selectedOptionId !== null) return 'answered'
  const expiresMs = row.expiresAt instanceof Date ? row.expiresAt.getTime() : Number(row.expiresAt)
  return expiresMs <= now ? 'expired' : 'pending'
}

export function toAgentPromptResponse(row: AgentPromptRow, now = Date.now()): AgentPromptResponseDTO {
  const options = parsePromptOptions(row.optionsJson)
  const selected = row.selectedOptionId ? options.find((o) => o.id === row.selectedOptionId) : null
  const expiresAt = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt)
  const respondedAt = row.respondedAt
    ? row.respondedAt instanceof Date
      ? row.respondedAt.toISOString()
      : new Date(row.respondedAt).toISOString()
    : null

  return {
    id: row.id,
    status: computePromptStatus(row, now),
    options,
    selectedOptionId: row.selectedOptionId ?? null,
    selectedLabel: selected?.label ?? null,
    respondedVia: (row.respondedVia as AgentPromptVia | null) ?? null,
    respondedAt,
    expiresAt: expiresAt.toISOString(),
  }
}

/** Readable only by the creator, the target recipient, or a workspace admin. */
export function canReadAgentPrompt(
  caller: { id: string; role: string; isGuest?: boolean },
  prompt: Pick<AgentPromptRow, 'createdByUserId' | 'targetUserId'>,
): boolean {
  if (caller.id === prompt.createdByUserId || caller.id === prompt.targetUserId) return true
  return !caller.isGuest && caller.role === 'admin'
}

export async function createAgentPromptRow(
  database: AgentPromptDatabase,
  input: {
    id?: string
    notificationId: number | null
    pageId: string | null
    createdByUserId: string
    targetUserId: string
    title: string | null
    message: string
    options: AgentPromptOption[]
    expiresAt: Date
  },
): Promise<AgentPromptRow> {
  const id = input.id ?? ulid().toLowerCase()
  const [row] = await database
    .insert(tables.agentPrompts)
    .values({
      id,
      notificationId: input.notificationId,
      pageId: input.pageId,
      createdByUserId: input.createdByUserId,
      targetUserId: input.targetUserId,
      title: input.title,
      message: input.message,
      optionsJson: JSON.stringify(input.options),
      expiresAt: input.expiresAt,
      createdAt: new Date(),
    })
    .returning()
  return row!
}

export type RespondPromptResult =
  | { ok: true; prompt: AgentPromptResponseDTO; row: AgentPromptRow; selectedOption: AgentPromptOption }
  | {
      ok: false
      status: 400 | 403 | 404 | 409 | 410
      code: string
      message: string
      prompt?: AgentPromptResponseDTO
    }

export interface RespondPromptDeps {
  db: AgentPromptDatabase
  onResponded?: (row: AgentPromptRow, selectedOption: AgentPromptOption) => Promise<void>
}

/**
 * Atomically records a user's selection on an interactive agent prompt.
 * Uses a conditional UPDATE (`WHERE id = ? AND selected_option_id IS NULL AND expires_at > ?`) so concurrent taps
 * across channels (in-app, Telegram, email link) are strictly idempotent: first valid answer wins.
 */
export async function respondToAgentPromptCore(
  deps: RespondPromptDeps,
  input: {
    promptId: string
    optionId: string
    actorUserId: string
    via: AgentPromptVia
    now?: number
  },
): Promise<RespondPromptResult> {
  const now = input.now ?? Date.now()
  const [existing] = await deps.db
    .select()
    .from(tables.agentPrompts)
    .where(eq(tables.agentPrompts.id, input.promptId))
    .limit(1)

  if (!existing) {
    return { ok: false, status: 404, code: 'prompt_not_found', message: 'Prompt not found' }
  }
  if (existing.targetUserId !== input.actorUserId) {
    return { ok: false, status: 403, code: 'forbidden', message: 'Only the recipient can respond to this prompt' }
  }

  const options = parsePromptOptions(existing.optionsJson)
  const selectedOption = options.find((o) => o.id === input.optionId)
  if (!selectedOption) {
    return { ok: false, status: 400, code: 'invalid_option', message: 'That option is not valid for this prompt' }
  }

  const respondedAt = new Date(now)
  const [updated] = await deps.db
    .update(tables.agentPrompts)
    .set({
      selectedOptionId: selectedOption.id,
      respondedByUserId: input.actorUserId,
      respondedVia: input.via,
      respondedAt,
    })
    .where(
      and(
        eq(tables.agentPrompts.id, input.promptId),
        isNull(tables.agentPrompts.selectedOptionId),
        gt(tables.agentPrompts.expiresAt, new Date(now)),
      ),
    )
    .returning()

  if (!updated) {
    const [latest] = await deps.db
      .select()
      .from(tables.agentPrompts)
      .where(eq(tables.agentPrompts.id, input.promptId))
      .limit(1)
    if (latest && latest.selectedOptionId !== null) {
      return {
        ok: false,
        status: 409,
        code: 'already_answered',
        message: 'This prompt has already been answered',
        prompt: toAgentPromptResponse(latest, now),
      }
    }
    return {
      ok: false,
      status: 410,
      code: 'prompt_expired',
      message: 'This prompt has expired',
      ...(latest ? { prompt: toAgentPromptResponse(latest, now) } : {}),
    }
  }

  if (deps.onResponded) {
    await deps.onResponded(updated, selectedOption)
  }

  return {
    ok: true,
    prompt: toAgentPromptResponse(updated, now),
    row: updated,
    selectedOption,
  }
}
