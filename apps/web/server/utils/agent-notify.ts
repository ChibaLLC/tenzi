import { count, eq } from 'drizzle-orm'
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import { ulid } from 'ulid'
import * as tables from '../db/schema'
import {
  AGENT_NOTIFY_LIMITS,
  AGENT_PROMPT_DEFAULT_EXPIRES_SEC,
  checkAgentNotifyAccess,
  type AgentNotifyCaller,
  type AgentNotifyChannel,
  type AgentNotifyInput,
  type AgentNotifyResult,
  type AgentPromptOption,
} from '../../shared/utils/agent-notify'
import { INTERNAL_ROLES } from '../../shared/utils/constants'
import type { PageChannelKind } from '../../shared/utils/pages'
import { createAgentPromptRow, type AgentPromptRow } from './agent-prompts/core'

/**
 * Core orchestration for agent-to-user notifications (`POST /api/v1/notifications`, MCP `notify_user`). Takes explicit
 * dependencies and database so unit tests can exercise real SQLite queries and delivery routing without booting Nuxt.
 */
export type AgentNotifyDatabase = BaseSQLiteDatabase<'async', any, any>

export interface AgentNotifyTargetRow {
  id: string
  name: string | null
  displayName: string | null
  email: string | null
  role: 'admin' | 'member' | 'viewer' | 'external'
  isGuest: boolean
  emailNotifications: boolean | null
  botAppId: string | null
  suspendedAt: Date | null
}

export interface AgentNotifyError {
  ok: false
  status: 400 | 403 | 404 | 429
  code: string
  message: string
  retryAfter?: number
}

export interface AgentPromptDraft {
  id: string
  options: AgentPromptOption[]
  expiresAt: Date
}

export interface AgentNotifyDeps {
  db: AgentNotifyDatabase
  hitRateLimits: (
    rules: { key: string; limit: number; windowMs: number }[],
  ) => Promise<{ allowed: boolean; retryAfter: number }>
  mailConfigured: () => Promise<boolean>
  sendNormal: (
    userId: string,
    data: {
      type: 'agent'
      message: string
      summary: string
      link?: string
      prompt?: AgentPromptDraft
    },
  ) => Promise<{ notificationId?: number | null } | void>
  sendNormalTelegramPrompt?: (
    prompt: AgentPromptRow,
    targetRole: AgentNotifyTargetRow['role'],
    link?: string,
  ) => Promise<boolean>
  sendUrgent: (input: {
    targetUser: { id: string; role: 'admin' | 'member' | 'viewer' }
    openedBy: { id: string; name: string }
    message: string
    title?: string
    link?: string
    prompt?: AgentPromptDraft
  }) => Promise<{
    pageId: string
    notificationId?: number | null
    deliveries: { channel: PageChannelKind; status: string }[]
  }>
  audit: (
    target: { id: string; name: string },
    data: { urgency: 'normal' | 'urgent'; channels: AgentNotifyChannel[]; pageId?: string; promptId?: string },
  ) => Promise<void>
}

function isInternalAccount(user: { role: string; isGuest: boolean }) {
  return !user.isGuest && (INTERNAL_ROLES as readonly string[]).includes(user.role)
}

function wantsEmailCopy(user: { emailNotifications: boolean | null; role: string; isGuest: boolean }) {
  return user.emailNotifications ?? !isInternalAccount(user)
}

function targetDisplayName(user: { id: string; name: string | null; displayName: string | null; isGuest: boolean }) {
  return user.displayName || user.name || `Guest ${user.id.slice(-6).toLowerCase()}`
}

/**
 * Resolves and validates the target user:
 *  - Unknown users, guests, and external users targeted by someone else return `404` so accounts can't be probed.
 *  - Bot accounts return `400`.
 *  - Suspended accounts return `400`.
 */
export async function findAgentNotifyTarget(
  database: AgentNotifyDatabase,
  caller: AgentNotifyCaller,
  targetUserId: string,
): Promise<{ ok: true; user: AgentNotifyTargetRow } | AgentNotifyError> {
  const [row] = await database
    .select({
      id: tables.users.id,
      name: tables.users.name,
      displayName: tables.users.displayName,
      email: tables.users.email,
      role: tables.users.role,
      isGuest: tables.users.isGuest,
      emailNotifications: tables.users.emailNotifications,
      botAppId: tables.users.botAppId,
      suspendedAt: tables.users.suspendedAt,
    })
    .from(tables.users)
    .where(eq(tables.users.id, targetUserId))
    .limit(1)

  if (!row || row.isGuest) {
    return { ok: false, status: 404, code: 'user_not_found', message: 'User not found' }
  }
  if (row.id !== caller.id && !isInternalAccount(row)) {
    return { ok: false, status: 404, code: 'user_not_found', message: 'User not found' }
  }
  if (row.botAppId) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_target',
      message:
        row.id === caller.id
          ? 'App accounts cannot receive notifications. Pass a teammate’s userId.'
          : 'App accounts cannot receive notifications',
    }
  }
  if (row.suspendedAt) {
    return { ok: false, status: 400, code: 'user_suspended', message: 'That account is suspended' }
  }
  return { ok: true, user: row }
}

/** Reports which delivery channels will be attempted for a normal notification, without leaking emails or endpoints. */
export async function detectNormalChannels(
  database: AgentNotifyDatabase,
  targetUser: Pick<AgentNotifyTargetRow, 'id' | 'email' | 'emailNotifications' | 'role' | 'isGuest'>,
  mailConfigured: boolean,
): Promise<AgentNotifyChannel[]> {
  const [[browserPush], [phonePush]] = await Promise.all([
    database
      .select({ n: count() })
      .from(tables.pushSubscriptions)
      .where(eq(tables.pushSubscriptions.userId, targetUser.id)),
    database.select({ n: count() }).from(tables.pushDevices).where(eq(tables.pushDevices.userId, targetUser.id)),
  ])
  const result: AgentNotifyChannel[] = ['in_app']
  if (Number(browserPush?.n ?? 0) > 0) result.push('webpush')
  if (Number(phonePush?.n ?? 0) > 0) result.push('app')
  if (mailConfigured && !!targetUser.email && wantsEmailCopy(targetUser)) result.push('email')
  return result
}

export async function runAgentNotify(
  deps: AgentNotifyDeps,
  caller: AgentNotifyCaller & { name: string },
  tokenKey: string,
  input: AgentNotifyInput,
): Promise<AgentNotifyResult | AgentNotifyError> {
  const access = checkAgentNotifyAccess(caller, input)
  if (!access.ok) return access

  const target = await findAgentNotifyTarget(deps.db, caller, access.targetUserId)
  if (!target.ok) return target

  const limits = AGENT_NOTIFY_LIMITS[input.urgency]
  const rate = await deps.hitRateLimits([
    { key: `agent-notify:${input.urgency}:token:${tokenKey}`, ...limits.token },
    { key: `agent-notify:${input.urgency}:target:${target.user.id}`, ...limits.target },
  ])
  if (!rate.allowed) {
    return {
      ok: false,
      status: 429,
      code: 'rate_limited',
      message: 'Too many notifications sent recently.',
      retryAfter: rate.retryAfter,
    }
  }

  const mailOn = await deps.mailConfigured()
  const targetName = targetDisplayName(target.user)

  const promptDraft: AgentPromptDraft | undefined = input.options?.length
    ? {
        id: ulid().toLowerCase(),
        options: input.options,
        expiresAt: new Date(Date.now() + (input.expiresInSec ?? AGENT_PROMPT_DEFAULT_EXPIRES_SEC) * 1000),
      }
    : undefined

  if (input.urgency === 'normal') {
    const sent = await deps.sendNormal(target.user.id, {
      type: 'agent',
      message: input.message,
      summary: input.title ?? input.message,
      link: input.link,
      ...(promptDraft ? { prompt: promptDraft } : {}),
    })
    let promptRow: AgentPromptRow | undefined
    if (promptDraft) {
      promptRow = await createAgentPromptRow(deps.db, {
        id: promptDraft.id,
        notificationId: sent?.notificationId ?? null,
        pageId: null,
        createdByUserId: caller.id,
        targetUserId: target.user.id,
        title: input.title ?? null,
        message: input.message,
        options: promptDraft.options,
        expiresAt: promptDraft.expiresAt,
      })
    }
    const channels = await detectNormalChannels(deps.db, target.user, mailOn)
    if (promptRow && deps.sendNormalTelegramPrompt) {
      const tgSent = await deps.sendNormalTelegramPrompt(promptRow, target.user.role, input.link)
      if (tgSent && !channels.includes('telegram')) channels.push('telegram')
    }
    await deps.audit(
      { id: target.user.id, name: targetName },
      { urgency: 'normal', channels, ...(promptRow ? { promptId: promptRow.id } : {}) },
    )
    return {
      ok: true,
      userId: target.user.id,
      urgency: 'normal',
      channels,
      ...(promptRow ? { promptId: promptRow.id, expiresAt: promptDraft!.expiresAt.toISOString() } : {}),
    }
  }

  const { pageId, notificationId, deliveries } = await deps.sendUrgent({
    targetUser: { id: target.user.id, role: target.user.role as 'admin' | 'member' | 'viewer' },
    openedBy: { id: caller.id, name: caller.name },
    message: input.message,
    title: input.title,
    link: input.link,
    ...(promptDraft ? { prompt: promptDraft } : {}),
  })
  let promptRow: AgentPromptRow | undefined
  if (promptDraft) {
    promptRow = await createAgentPromptRow(deps.db, {
      id: promptDraft.id,
      notificationId: notificationId ?? null,
      pageId,
      createdByUserId: caller.id,
      targetUserId: target.user.id,
      title: input.title ?? null,
      message: input.message,
      options: promptDraft.options,
      expiresAt: promptDraft.expiresAt,
    })
  }
  const queued = new Set<AgentNotifyChannel>(['in_app'])
  const held = new Set<AgentNotifyChannel>()
  for (const d of deliveries) {
    if (d.status === 'skipped') continue
    queued.add(d.channel)
    if (d.status === 'held') held.add(d.channel)
  }
  if (mailOn && !!target.user.email && wantsEmailCopy(target.user)) queued.add('email')

  const channels = [...queued]
  const heldChannels = [...held]
  await deps.audit(
    { id: target.user.id, name: targetName },
    { urgency: 'urgent', channels, pageId, ...(promptRow ? { promptId: promptRow.id } : {}) },
  )
  return {
    ok: true,
    userId: target.user.id,
    urgency: 'urgent',
    pageId,
    channels,
    ...(heldChannels.length ? { heldChannels } : {}),
    ...(promptRow ? { promptId: promptRow.id, expiresAt: promptDraft!.expiresAt.toISOString() } : {}),
  }
}
