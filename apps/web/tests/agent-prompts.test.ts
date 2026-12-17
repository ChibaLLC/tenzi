// Interactive agent prompts (`POST /api/v1/notifications` with `options`, `GET /api/v1/notifications/prompts/:id`,
// `POST /api/notifications/prompts/:id/respond`, Telegram `ap:` callbacks, signed `/ap/` links, realtime & PAT tickets).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createClient } from '@libsql/client'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { test } from 'vitest'
import * as tables from '../server/db/schema.ts'
import { agentNotifyBody, agentPromptButtonData, readAgentPromptButtonData } from '../shared/utils/agent-notify.ts'
import { AUDIT_ACTIONS, redactAuditData } from '../shared/utils/audit.ts'
import { API_SCOPES, WEBHOOK_EVENTS } from '../shared/utils/constants.ts'
import { runAgentNotify, type AgentNotifyDeps } from '../server/utils/agent-notify.ts'
import {
  canReadAgentPrompt,
  createAgentPromptRow,
  respondToAgentPromptCore,
  signAgentPromptLink,
  toAgentPromptResponse,
  verifyAgentPromptLink,
} from '../server/utils/agent-prompts/core.ts'

async function database() {
  const db = drizzle(createClient({ url: ':memory:' }))
  const dir = fileURLToPath(new URL('../server/db/migrations/sqlite/', import.meta.url))
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const source = readFileSync(dir + file, 'utf8')
    for (const statement of source
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)) {
      await db.run(sql.raw(statement))
    }
  }
  return db
}

async function seedUsers(db: Awaited<ReturnType<typeof database>>) {
  await db.insert(tables.users).values([
    {
      id: 'usr_admin',
      name: 'alice',
      displayName: 'Alice Admin',
      email: 'alice@example.com',
      role: 'admin',
      isGuest: false,
    },
    {
      id: 'usr_member',
      name: 'bob',
      displayName: 'Bob Member',
      email: 'bob@example.com',
      role: 'member',
      isGuest: false,
    },
    {
      id: 'usr_other',
      name: 'carol',
      displayName: 'Carol Member',
      email: 'carol@example.com',
      role: 'member',
      isGuest: false,
    },
    {
      id: 'usr_ext',
      name: 'dana',
      displayName: 'Dana External',
      email: 'dana@example.com',
      role: 'external',
      isGuest: false,
    },
  ])
}

const sampleOptions = [
  { id: 'approve', label: 'Approve deploy', style: 'primary' as const },
  { id: 'hold', label: 'Hold', style: 'neutral' as const },
  { id: 'rollback', label: 'Rollback', style: 'danger' as const },
]

test('agentNotifyBody validates interactive options and expiresInSec', () => {
  const ok = agentNotifyBody.safeParse({
    message: 'Deploy v2.4.0 to production?',
    options: sampleOptions,
    expiresInSec: 3600,
  })
  assert.equal(ok.success, true)

  // Too few / too many options
  assert.equal(
    agentNotifyBody.safeParse({ message: 'Pick one', options: [{ id: 'only', label: 'Only' }] }).success,
    false,
  )
  assert.equal(
    agentNotifyBody.safeParse({
      message: 'Too many',
      options: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `opt_${n}`, label: `Option ${n}` })),
    }).success,
    false,
  )

  // Duplicate option ids rejected
  assert.equal(
    agentNotifyBody.safeParse({
      message: 'Dupes',
      options: [
        { id: 'yes', label: 'Yes' },
        { id: 'yes', label: 'Also yes' },
      ],
    }).success,
    false,
  )

  // Invalid option id characters or length
  assert.equal(
    agentNotifyBody.safeParse({
      message: 'Bad id',
      options: [
        { id: 'UPPER', label: 'Upper' },
        { id: 'ok', label: 'Ok' },
      ],
    }).success,
    false,
  )
  assert.equal(
    agentNotifyBody.safeParse({
      message: 'Long id',
      options: [
        { id: 'a'.repeat(17), label: 'Too long' },
        { id: 'ok', label: 'Ok' },
      ],
    }).success,
    false,
  )

  // Expiry bounds (60..604800)
  assert.equal(agentNotifyBody.safeParse({ message: 'Fast', options: sampleOptions, expiresInSec: 30 }).success, false)
  assert.equal(
    agentNotifyBody.safeParse({ message: 'Slow', options: sampleOptions, expiresInSec: 604_801 }).success,
    false,
  )
})

test('runAgentNotify creates an agent_prompts row, delivers Telegram for normal prompts, and returns promptId', async () => {
  const db = await database()
  await seedUsers(db)

  let telegramCalled = false
  let auditedPromptId: string | undefined
  const deps: AgentNotifyDeps = {
    db,
    hitRateLimits: async () => ({ allowed: true, retryAfter: 0 }),
    mailConfigured: async () => false,
    sendNormal: async (userId, data) => {
      const [row] = await db
        .insert(tables.notifications)
        .values({ userId, type: data.type, message: data.message, link: data.link ?? null })
        .returning()
      return { notificationId: row!.id }
    },
    sendNormalTelegramPrompt: async () => {
      telegramCalled = true
      return true
    },
    sendUrgent: async () => ({ pageId: 'pg_unused', deliveries: [] }),
    audit: async (_target, data) => {
      auditedPromptId = data.promptId
    },
  }

  const parsed = agentNotifyBody.parse({
    userId: 'usr_member',
    title: 'Deploy approval',
    message: 'Release v2.4.0 to production?',
    options: sampleOptions,
    expiresInSec: 1800,
  })
  const res = await runAgentNotify(
    deps,
    { id: 'usr_admin', name: 'alice', role: 'admin', isGuest: false },
    'tok_1',
    parsed,
  )

  assert.equal(res.ok, true)
  if (!res.ok) return
  assert.ok(res.promptId)
  assert.ok(res.expiresAt)
  assert.equal(telegramCalled, true)
  assert.equal(auditedPromptId, res.promptId)
  assert.ok(res.channels.includes('in_app'))
  assert.ok(res.channels.includes('telegram'))

  const [saved] = await db.select().from(tables.agentPrompts).where(eq(tables.agentPrompts.id, res.promptId!))
  assert.ok(saved)
  assert.equal(saved.createdByUserId, 'usr_admin')
  assert.equal(saved.targetUserId, 'usr_member')
  assert.ok(saved.notificationId !== null)
})

test('respondToAgentPromptCore is strictly idempotent under concurrent taps and rejects expired/unauthorized calls', async () => {
  const db = await database()
  await seedUsers(db)

  const now = Date.now()
  const prompt = await createAgentPromptRow(db, {
    notificationId: null,
    pageId: null,
    createdByUserId: 'usr_admin',
    targetUserId: 'usr_member',
    title: 'Deploy approval',
    message: 'Proceed with release?',
    options: sampleOptions,
    expiresAt: new Date(now + 60_000),
  })

  // Unauthorized responder (not targetUserId) -> 403
  const forbidden = await respondToAgentPromptCore(
    { db },
    { promptId: prompt.id, optionId: 'approve', actorUserId: 'usr_other', via: 'in_app', now },
  )
  assert.equal(forbidden.ok, false)
  if (!forbidden.ok) assert.equal(forbidden.status, 403)

  // Invalid option -> 400
  const invalid = await respondToAgentPromptCore(
    { db },
    { promptId: prompt.id, optionId: 'nope', actorUserId: 'usr_member', via: 'in_app', now },
  )
  assert.equal(invalid.ok, false)
  if (!invalid.ok) assert.equal(invalid.status, 400)

  // Concurrent double-respond race: exactly one succeeds, one gets 409
  const publishedEvents: { promptId: string; optionId: string; via: string }[] = []
  const deps = {
    db,
    onResponded: async (row: typeof tables.agentPrompts.$inferSelect, opt: { id: string; label: string }) => {
      publishedEvents.push({ promptId: row.id, optionId: opt.id, via: row.respondedVia ?? '' })
    },
  }
  const [first, second] = await Promise.all([
    respondToAgentPromptCore(deps, {
      promptId: prompt.id,
      optionId: 'approve',
      actorUserId: 'usr_member',
      via: 'in_app',
      now,
    }),
    respondToAgentPromptCore(deps, {
      promptId: prompt.id,
      optionId: 'rollback',
      actorUserId: 'usr_member',
      via: 'telegram',
      now,
    }),
  ])

  const winners = [first, second].filter((r) => r.ok)
  const losers = [first, second].filter((r) => !r.ok)
  assert.equal(winners.length, 1)
  assert.equal(losers.length, 1)
  assert.equal(publishedEvents.length, 1)
  if (!losers[0]!.ok) {
    assert.equal(losers[0]!.status, 409)
    assert.equal(losers[0]!.code, 'already_answered')
  }

  // Expired prompt returns 410 and reports status 'expired'
  const expiredPrompt = await createAgentPromptRow(db, {
    notificationId: null,
    pageId: null,
    createdByUserId: 'usr_admin',
    targetUserId: 'usr_member',
    title: null,
    message: 'Old question',
    options: sampleOptions,
    expiresAt: new Date(now - 1000),
  })
  assert.equal(toAgentPromptResponse(expiredPrompt, now).status, 'expired')
  const expRes = await respondToAgentPromptCore(
    { db },
    { promptId: expiredPrompt.id, optionId: 'approve', actorUserId: 'usr_member', via: 'link', now },
  )
  assert.equal(expRes.ok, false)
  if (!expRes.ok) {
    assert.equal(expRes.status, 410)
    assert.equal(expRes.code, 'prompt_expired')
  }
})

test('read permissions and external-user isolation', async () => {
  const db = await database()
  await seedUsers(db)

  const prompt = await createAgentPromptRow(db, {
    notificationId: null,
    pageId: null,
    createdByUserId: 'usr_member',
    targetUserId: 'usr_other',
    title: null,
    message: 'Internal question',
    options: sampleOptions,
    expiresAt: new Date(Date.now() + 60_000),
  })

  // Creator, recipient, and admin can read; unrelated member and external user cannot
  assert.equal(canReadAgentPrompt({ id: 'usr_member', role: 'member' }, prompt), true)
  assert.equal(canReadAgentPrompt({ id: 'usr_other', role: 'member' }, prompt), true)
  assert.equal(canReadAgentPrompt({ id: 'usr_admin', role: 'admin' }, prompt), true)
  assert.equal(canReadAgentPrompt({ id: 'usr_ext', role: 'external' }, prompt), false)
  assert.equal(canReadAgentPrompt({ id: 'usr_random', role: 'member' }, prompt), false)

  // External user can only create prompts targeting themselves
  const deps: AgentNotifyDeps = {
    db,
    hitRateLimits: async () => ({ allowed: true, retryAfter: 0 }),
    mailConfigured: async () => false,
    sendNormal: async () => ({ notificationId: null }),
    sendUrgent: async () => ({ pageId: 'pg_x', deliveries: [] }),
    audit: async () => {},
  }
  const extToOther = await runAgentNotify(
    deps,
    { id: 'usr_ext', name: 'dana', role: 'external', isGuest: false },
    'tok_ext',
    agentNotifyBody.parse({ userId: 'usr_member', message: 'Hi', options: sampleOptions }),
  )
  assert.equal(extToOther.ok, false)
  if (!extToOther.ok) assert.equal(extToOther.status, 403)

  const extToSelf = await runAgentNotify(
    deps,
    { id: 'usr_ext', name: 'dana', role: 'external', isGuest: false },
    'tok_ext',
    agentNotifyBody.parse({ message: 'Self check', options: sampleOptions }),
  )
  assert.equal(extToSelf.ok, true)
})

test('Telegram ap: callback_data stays under 64 bytes and parses strictly', () => {
  const promptId = '01ma27bqk38pm77tmrrt7yryv5'
  const optionId = 'approve_deploy_1'
  const data = agentPromptButtonData(promptId, optionId)
  assert.equal(data, `ap:${promptId}:${optionId}`)
  assert.ok(Buffer.byteLength(data, 'utf8') <= 64)
  assert.deepEqual(readAgentPromptButtonData(data), { promptId, optionId })
  assert.equal(readAgentPromptButtonData('ack:pg_01ma27bqk38pm77tmrrt7yryv5'), null)
  assert.equal(readAgentPromptButtonData('ap:short:opt'), null)
  assert.equal(readAgentPromptButtonData('ap:01ma27bqk38pm77tmrrt7yryv5:BAD!'), null)
})

test('signed /ap/ links verify with WebCrypto HMAC and reject tampered or expired tokens', async () => {
  const key = new Uint8Array(32).fill(42)
  const now = 1_800_000_000_000
  const exp = Math.floor((now + 3600_000) / 1000)
  const promptId = '01ma27bqk38pm77tmrrt7yryv5'
  const sig = await signAgentPromptLink(key, { promptId, optionId: 'approve', exp })

  assert.equal(await verifyAgentPromptLink(key, { promptId, optionId: 'approve', exp }, sig, now), true)
  // Tampered optionId fails
  assert.equal(await verifyAgentPromptLink(key, { promptId, optionId: 'rollback', exp }, sig, now), false)
  // Tampered signature fails
  assert.equal(await verifyAgentPromptLink(key, { promptId, optionId: 'approve', exp }, `${sig}x`, now), false)
  // Expired timestamp fails
  assert.equal(await verifyAgentPromptLink(key, { promptId, optionId: 'approve', exp }, sig, (exp + 1) * 1000), false)
})

test('scopes, webhooks, audit actions, PAT realtime ticket, and Telegram ap: handler are wired', () => {
  assert.ok((API_SCOPES as readonly string[]).includes('notifications:read'))
  assert.ok((API_SCOPES as readonly string[]).includes('notifications:write'))
  assert.ok((WEBHOOK_EVENTS as readonly string[]).includes('agent_prompt.responded'))
  assert.ok('agent.prompt_responded' in AUDIT_ACTIONS)

  const redacted = redactAuditData('agent.prompt_responded', {
    selectedOptionId: 'approve',
    label: 'Approve deploy',
    via: 'telegram',
    secretToken: 'should-be-stripped',
  })
  assert.deepEqual(redacted, { selectedOptionId: 'approve', label: 'Approve deploy', via: 'telegram' })

  // Verify PAT realtime ticket endpoint accepts notifications:write / notifications:read bearer tokens
  const ticketSource = readFileSync(
    fileURLToPath(new URL('../server/api/realtime/ticket.post.ts', import.meta.url)),
    'utf8',
  )
  assert.match(ticketSource, /authenticateToken/)
  assert.match(ticketSource, /notifications:write/)
  assert.match(ticketSource, /notifications:read/)

  // Verify Telegram webhook handler routes ap: callbacks to respondToAgentPrompt
  const tgSource = readFileSync(fileURLToPath(new URL('../server/utils/pages/telegram.ts', import.meta.url)), 'utf8')
  assert.match(tgSource, /readAgentPromptButtonData/)
  assert.match(tgSource, /respondToAgentPrompt/)
  assert.match(tgSource, /✓ Selected:/)
})
