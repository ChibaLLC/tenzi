// Agent-to-user notifications (`POST /api/v1/notifications`, MCP `notify_user`): validation, link safety, role &
// scope isolation, channel routing (normal & urgent paging), rate limits, audit redaction and MCP registration.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createClient } from '@libsql/client'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { test } from 'vitest'
import { z } from 'zod'
import * as tables from '../server/db/schema.ts'
import {
  AGENT_NOTIFY_LIMITS,
  agentNotifyBody,
  checkAgentNotifyAccess,
  isSafeRelativeLink,
} from '../shared/utils/agent-notify.ts'
import { AUDIT_ACTIONS, redactAuditData } from '../shared/utils/audit.ts'
import { API_SCOPES } from '../shared/utils/constants.ts'
import { channelsForPage, defaultPagingPrefs, quietDecision, type PageChannelKind } from '../shared/utils/pages.ts'
import { runAgentNotify, type AgentNotifyDeps } from '../server/utils/agent-notify.ts'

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

/** Real SQLite fixed-window rate limiter matching `server/utils/rate-limit.ts`. */
function makeRateLimiter(db: Awaited<ReturnType<typeof database>>, now = () => Date.now()) {
  return async (rules: { key: string; limit: number; windowMs: number }[]) => {
    const t = now()
    let allowed = true
    let retryAfter = 0
    for (const rule of rules) {
      const fresh = sql`${tables.rateLimits.windowStart} > ${t - rule.windowMs}`
      const [row] = await db
        .insert(tables.rateLimits)
        .values({ key: rule.key, windowStart: t, count: 1 })
        .onConflictDoUpdate({
          target: tables.rateLimits.key,
          set: {
            count: sql`CASE WHEN ${fresh} THEN ${tables.rateLimits.count} + 1 ELSE 1 END`,
            windowStart: sql`CASE WHEN ${fresh} THEN ${tables.rateLimits.windowStart} ELSE ${t} END`,
          },
        })
        .returning()
      if (row && row.count > rule.limit) {
        const seconds = Math.max(1, Math.ceil((row.windowStart + rule.windowMs - t) / 1000))
        retryAfter = allowed ? seconds : Math.max(retryAfter, seconds)
        allowed = false
      }
    }
    return { allowed, retryAfter }
  }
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
      emailNotifications: true,
    },
    {
      id: 'usr_member',
      name: 'bob',
      displayName: 'Bob Member',
      email: 'bob@example.com',
      role: 'member',
      isGuest: false,
      emailNotifications: false,
    },
    {
      id: 'usr_viewer',
      name: 'vera',
      displayName: 'Vera Viewer',
      email: 'vera@example.com',
      role: 'viewer',
      isGuest: false,
      emailNotifications: null,
    },
    {
      id: 'usr_external',
      name: 'carl',
      displayName: 'Carl Customer',
      email: 'carl@customer.example.com',
      role: 'external',
      isGuest: false,
      emailNotifications: null,
    },
    {
      id: 'usr_suspended',
      name: 'sam',
      displayName: 'Sam Suspended',
      email: 'sam@example.com',
      role: 'member',
      isGuest: false,
      suspendedAt: new Date(),
    },
    {
      id: 'usr_bot',
      name: 'release_bot',
      role: 'member',
      isGuest: false,
      botAppId: 'app_release',
    },
    {
      id: 'usr_guest',
      role: 'external',
      isGuest: true,
    },
  ])
}

function makeHarness(
  db: Awaited<ReturnType<typeof database>>,
  options: { mailConfigured?: boolean; now?: () => number } = {},
) {
  const normalCalls: { userId: string; data: { type: 'agent'; message: string; summary: string; link?: string } }[] = []
  const urgentCalls: {
    targetUser: { id: string; role: 'admin' | 'member' | 'viewer' }
    openedBy: { id: string; name: string }
    message: string
    title?: string
    link?: string
  }[] = []
  const auditCalls: { target: { id: string; name: string }; data: Record<string, unknown> }[] = []
  const now = options.now ?? (() => Date.now())

  const deps: AgentNotifyDeps = {
    db,
    hitRateLimits: makeRateLimiter(db, now),
    mailConfigured: async () => options.mailConfigured ?? true,
    sendNormal: async (userId, data) => {
      normalCalls.push({ userId, data })
      await db.insert(tables.notifications).values({
        userId,
        type: data.type,
        message: data.message,
        link: data.link ?? null,
      })
    },
    sendUrgent: async (input) => {
      urgentCalls.push(input)
      const pageId = `pg_test${String(urgentCalls.length).padStart(22, '0')}`
      const t = now()
      await db.insert(tables.pages).values({
        id: pageId,
        dedupeKey: `agent:${pageId}`,
        source: 'agent',
        subjectType: 'agent',
        subjectId: input.targetUser.id,
        severity: 'urgent',
        state: 'open',
        decision: {
          declaredBy: 'agent',
          targetUserId: input.targetUser.id,
          title: input.title ?? null,
          link: input.link ?? null,
        },
        reason: input.message,
        step: 1,
        nextEscalationAt: null,
        openedById: input.openedBy.id,
        createdAt: new Date(t),
        updatedAt: new Date(t),
      })
      const [prefRow] = await db
        .select()
        .from(tables.pagingPreferences)
        .where(eq(tables.pagingPreferences.userId, input.targetUser.id))
      const prefs = prefRow ? prefRow : defaultPagingPrefs(input.targetUser.role)
      const userChans = await db
        .select()
        .from(tables.userChannels)
        .where(eq(tables.userChannels.userId, input.targetUser.id))
      const browsers = await db
        .select()
        .from(tables.pushSubscriptions)
        .where(eq(tables.pushSubscriptions.userId, input.targetUser.id))
      const phones = await db
        .select()
        .from(tables.pushDevices)
        .where(eq(tables.pushDevices.userId, input.targetUser.id))
      const targets = channelsForPage({
        prefs,
        channels: userChans,
        hasBrowser: browsers.length > 0,
        hasPhone: phones.length > 0,
        severity: 'urgent',
      })
      const quiet = quietDecision(prefs, 'urgent', t)
      const deliveries: { channel: PageChannelKind; status: string }[] = targets.map((target) => ({
        channel: target.channel,
        status: quiet.send ? 'pending' : 'held',
      }))
      await db.insert(tables.notifications).values({
        userId: input.targetUser.id,
        type: 'agent',
        message: input.message,
        link: input.link ?? `/paging?page=${pageId}`,
      })
      return { pageId, deliveries }
    },
    audit: async (target, data) => {
      auditCalls.push({ target, data: redactAuditData('agent.notify', data) })
    },
  }

  return { deps, normalCalls, urgentCalls, auditCalls }
}

// ---------------------------------------------------------------------------------------------------------------------
// Link & body validation
// ---------------------------------------------------------------------------------------------------------------------

test('isSafeRelativeLink accepts clean in-app paths and rejects open redirects, schemes and control chars', () => {
  for (const good of [
    '/',
    '/tickets/42',
    '/projects/WEB/12',
    '/conversations?c=7',
    '/tickets/42#comment-5',
    '/paging?page=pg_123',
  ]) {
    assert.equal(isSafeRelativeLink(good), true, `expected valid: ${good}`)
  }
  for (const bad of [
    '',
    'tickets/42',
    'https://evil.com',
    'http://evil.com/tickets/1',
    '//evil.com',
    '//evil.com/path',
    '/\\evil.com',
    'javascript:alert(1)',
    '/javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '/tickets/1\r\nSet-Cookie: evil=1',
    '/tickets/1\nfoo',
    '/tickets/1\x00',
    '/https://evil.com',
  ]) {
    assert.equal(isSafeRelativeLink(bad), false, `expected rejected: ${JSON.stringify(bad)}`)
  }
})

test('agentNotifyBody validates message, title, link, urgency and generates JSON Schema cleanly', () => {
  const minimal = agentNotifyBody.parse({ message: '  Build finished  ' })
  assert.deepEqual(minimal, { message: 'Build finished', urgency: 'normal' })

  const full = agentNotifyBody.parse({
    userId: 'usr_member',
    title: 'Deploy ready',
    message: 'Staging passed all checks.',
    link: '/projects/WEB/12',
    urgency: 'urgent',
  })
  assert.equal(full.urgency, 'urgent')
  assert.equal(full.link, '/projects/WEB/12')

  assert.throws(() => agentNotifyBody.parse({ message: '   ' }))
  assert.throws(() => agentNotifyBody.parse({ message: 'x'.repeat(501) }))
  assert.throws(() => agentNotifyBody.parse({ message: 'ok', title: 'x'.repeat(121) }))
  assert.throws(() => agentNotifyBody.parse({ message: 'ok', link: 'https://evil.com' }))
  assert.throws(() => agentNotifyBody.parse({ message: 'ok', link: '//evil.com' }))
  assert.throws(() => agentNotifyBody.parse({ message: 'ok', link: 'javascript:alert(1)' }))
  assert.throws(() => agentNotifyBody.parse({ message: 'ok', urgency: 'critical' }))

  // MCP (`server/routes/mcp.ts`) calls `z.toJSONSchema(field, { io: 'input' })` for every field,
  // and OpenAPI (`openapi.json.get.ts`) converts the full body schema.
  for (const [name, field] of Object.entries(agentNotifyBody.shape)) {
    const schema = z.toJSONSchema(field, { io: 'input' })
    assert.ok(schema && typeof schema === 'object', `MCP JSON schema failed for ${name}`)
  }
  const openapiSchema = z.toJSONSchema(agentNotifyBody, { io: 'input', unrepresentable: 'any' }) as {
    properties?: Record<string, unknown>
    required?: string[]
  }
  assert.deepEqual(openapiSchema.required, ['message'])
  assert.ok(openapiSchema.properties?.userId)
  assert.ok(openapiSchema.properties?.urgency)
})

// ---------------------------------------------------------------------------------------------------------------------
// Normal delivery (self default + explicit teammate)
// ---------------------------------------------------------------------------------------------------------------------

test('notify_user normal delivery defaults to token owner and reports queued channels without leaking secrets', async () => {
  const db = await database()
  await seedUsers(db)
  await db.insert(tables.pushSubscriptions).values({
    userId: 'usr_admin',
    endpoint: 'https://push.example.com/secret-subscription-token',
    p256dh: 'pub',
    auth: 'secret-auth',
  })
  const { deps, normalCalls, auditCalls } = makeHarness(db, { mailConfigured: true })

  const result = await runAgentNotify(
    deps,
    { id: 'usr_admin', role: 'admin', isGuest: false, name: 'Alice Admin' },
    'tok_1',
    agentNotifyBody.parse({ title: 'PR merged', message: 'Release v2.1 is live.', link: '/projects/WEB/4' }),
  )

  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.userId, 'usr_admin')
  assert.equal(result.urgency, 'normal')
  assert.deepEqual(result.channels, ['in_app', 'webpush', 'email'])
  assert.equal(normalCalls.length, 1)
  assert.deepEqual(normalCalls[0], {
    userId: 'usr_admin',
    data: { type: 'agent', message: 'Release v2.1 is live.', summary: 'PR merged', link: '/projects/WEB/4' },
  })
  // Never leak email addresses or push endpoints in the JSON response.
  const serialized = JSON.stringify(result)
  assert.ok(!serialized.includes('alice@example.com'))
  assert.ok(!serialized.includes('secret-subscription-token'))
  assert.ok(!serialized.includes('secret-auth'))
  // Audit log recorded without message or title.
  assert.equal(auditCalls.length, 1)
  assert.deepEqual(auditCalls[0], {
    target: { id: 'usr_admin', name: 'Alice Admin' },
    data: { urgency: 'normal', channels: ['in_app', 'webpush', 'email'] },
  })
})

test('notify_user normal delivery to an explicit active teammate', async () => {
  const db = await database()
  await seedUsers(db)
  await db.insert(tables.apiTokens).values({
    id: 'grant_bob',
    userId: 'usr_member',
    name: 'Phone',
    kind: 'oauth',
    keyHash: 'hash_bob_phone',
    keyPrefix: 'tko_bob',
    scopes: ['tickets:read'],
  })
  await db.insert(tables.pushDevices).values({
    userId: 'usr_member',
    grantId: 'grant_bob',
    platform: 'ios',
    provider: 'apns',
    token: 'apns-secret-device-token',
  })
  const { deps, normalCalls } = makeHarness(db, { mailConfigured: true })

  const result = await runAgentNotify(
    deps,
    { id: 'usr_admin', role: 'admin', isGuest: false, name: 'Alice Admin' },
    'tok_1',
    agentNotifyBody.parse({ userId: 'usr_member', message: 'Ticket #42 needs a review.', link: '/tickets/42' }),
  )

  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.userId, 'usr_member')
  // Bob has emailNotifications: false, phone registered, no browser push.
  assert.deepEqual(result.channels, ['in_app', 'app'])
  assert.equal(normalCalls[0]?.data.summary, 'Ticket #42 needs a review.')
  assert.ok(!JSON.stringify(result).includes('apns-secret-device-token'))
  assert.ok(!JSON.stringify(result).includes('bob@example.com'))
})

// ---------------------------------------------------------------------------------------------------------------------
// Urgent delivery through personal paging channels
// ---------------------------------------------------------------------------------------------------------------------

test('notify_user urgent delivery routes through personal paging channels and urgent push without leaking channel secrets', async () => {
  const db = await database()
  await seedUsers(db)
  await db.insert(tables.userChannels).values([
    {
      userId: 'usr_member',
      provider: 'telegram',
      externalUserId: '123456789',
      externalChatId: '987654321',
      displayName: '@bob_tg',
      severities: 'urgent',
      enabled: true,
      state: 'connected',
    },
    {
      userId: 'usr_member',
      provider: 'ntfy',
      displayName: 'ntfy.sh/bob-secret-topic',
      config: 'enc:v1:secret-ntfy-url',
      severities: 'urgent',
      enabled: true,
      state: 'connected',
    },
  ])
  await db.insert(tables.pushSubscriptions).values({
    userId: 'usr_member',
    endpoint: 'https://push.example.com/bob-browser',
    p256dh: 'pub',
    auth: 'auth',
  })
  const { deps, urgentCalls, auditCalls } = makeHarness(db)

  const result = await runAgentNotify(
    deps,
    { id: 'usr_admin', role: 'admin', isGuest: false, name: 'Alice Admin' },
    'tok_1',
    agentNotifyBody.parse({
      userId: 'usr_member',
      title: 'Production migration paused',
      message: 'Need manual approval to continue migration 0042.',
      link: '/projects/OPS/9',
      urgency: 'urgent',
    }),
  )

  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.urgency, 'urgent')
  assert.ok(result.pageId?.startsWith('pg_'))
  assert.deepEqual(result.channels, ['in_app', 'telegram', 'ntfy', 'webpush'])
  assert.equal(urgentCalls.length, 1)

  // Verify the created `pages` row has `source: 'agent'`, `subjectType: 'agent'`, and never escalates to other admins.
  const [pageRow] = await db.select().from(tables.pages).where(eq(tables.pages.id, result.pageId!))
  assert.ok(pageRow)
  assert.equal(pageRow.source, 'agent')
  assert.equal(pageRow.subjectType, 'agent')
  assert.equal(pageRow.subjectId, 'usr_member')
  assert.equal(pageRow.nextEscalationAt, null)
  assert.equal(pageRow.step, 1)

  // Never expose chat IDs, ntfy URLs/topics, push endpoints, or emails in response or audit.
  const serialized = JSON.stringify(result)
  assert.ok(!serialized.includes('987654321'))
  assert.ok(!serialized.includes('bob-secret-topic'))
  assert.ok(!serialized.includes('bob-browser'))
  assert.ok(!serialized.includes('bob@example.com'))
  assert.equal(auditCalls[0]?.data.pageId, result.pageId)
})

test('notify_user urgent delivery reports heldChannels during recipient quiet hours', async () => {
  const db = await database()
  await seedUsers(db)
  await db.insert(tables.pagingPreferences).values({
    userId: 'usr_member',
    ...defaultPagingPrefs('member'),
    quietStart: '22:00',
    quietEnd: '07:00',
    timeZone: 'UTC',
  })
  await db.insert(tables.userChannels).values({
    userId: 'usr_member',
    provider: 'telegram',
    externalUserId: '555',
    externalChatId: '555',
    displayName: '@bob_tg',
    severities: 'urgent',
    enabled: true,
    state: 'connected',
  })
  // 23:00 UTC is inside Bob's quiet hours.
  const { deps } = makeHarness(db, { now: () => Date.UTC(2026, 11, 10, 23, 0) })

  const result = await runAgentNotify(
    deps,
    { id: 'usr_admin', role: 'admin', isGuest: false, name: 'Alice Admin' },
    'tok_1',
    agentNotifyBody.parse({ userId: 'usr_member', message: 'Check job queue', urgency: 'urgent' }),
  )

  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.deepEqual(result.channels, ['in_app', 'telegram'])
  assert.deepEqual(result.heldChannels, ['telegram'])
})

// ---------------------------------------------------------------------------------------------------------------------
// Role isolation & target validation
// ---------------------------------------------------------------------------------------------------------------------

test('external users and guests may only notify themselves at normal urgency, never others or urgent', async () => {
  const db = await database()
  await seedUsers(db)
  const { deps, normalCalls } = makeHarness(db)
  const externalCaller = { id: 'usr_external', role: 'external', isGuest: false, name: 'Carl Customer' }

  // External notifying another user -> 403
  const otherUser = await runAgentNotify(
    deps,
    externalCaller,
    'tok_ext',
    agentNotifyBody.parse({ userId: 'usr_admin', message: 'Hello admin' }),
  )
  assert.equal(otherUser.ok, false)
  if (!otherUser.ok) assert.equal(otherUser.status, 403)

  // External requesting urgent paging (even for self) -> 403
  const urgentSelf = await runAgentNotify(
    deps,
    externalCaller,
    'tok_ext',
    agentNotifyBody.parse({ message: 'Wake up!', urgency: 'urgent' }),
  )
  assert.equal(urgentSelf.ok, false)
  if (!urgentSelf.ok) assert.equal(urgentSelf.status, 403)

  // Guest requesting urgent or another user -> 403
  const guestOther = checkAgentNotifyAccess(
    { id: 'usr_guest', role: 'external', isGuest: true },
    { userId: 'usr_admin', urgency: 'normal' },
  )
  assert.equal(guestOther.ok, false)
  const guestUrgent = checkAgentNotifyAccess(
    { id: 'usr_guest', role: 'external', isGuest: true },
    { urgency: 'urgent' },
  )
  assert.equal(guestUrgent.ok, false)

  // External notifying self at normal urgency -> allowed
  const selfNormal = await runAgentNotify(
    deps,
    externalCaller,
    'tok_ext',
    agentNotifyBody.parse({ message: 'Your report is ready', link: '/tickets/1' }),
  )
  assert.equal(selfNormal.ok, true)
  assert.equal(normalCalls.length, 1)
})

test('viewers may notify themselves but cannot notify other teammates', async () => {
  const db = await database()
  await seedUsers(db)
  const { deps } = makeHarness(db)
  const viewerCaller = { id: 'usr_viewer', role: 'viewer', isGuest: false, name: 'Vera Viewer' }

  const other = await runAgentNotify(
    deps,
    viewerCaller,
    'tok_viewer',
    agentNotifyBody.parse({ userId: 'usr_admin', message: 'Ping' }),
  )
  assert.equal(other.ok, false)
  if (!other.ok) assert.equal(other.status, 403)

  const self = await runAgentNotify(
    deps,
    viewerCaller,
    'tok_viewer',
    agentNotifyBody.parse({ message: 'Daily digest ready' }),
  )
  assert.equal(self.ok, true)
})

test('team callers get clean 404/400 for unknown, external, suspended or bot targets without leaking emails', async () => {
  const db = await database()
  await seedUsers(db)
  const { deps } = makeHarness(db)
  const admin = { id: 'usr_admin', role: 'admin', isGuest: false, name: 'Alice Admin' }

  const unknown = await runAgentNotify(
    deps,
    admin,
    'tok_1',
    agentNotifyBody.parse({ userId: 'usr_missing', message: 'Hi' }),
  )
  assert.equal(unknown.ok, false)
  if (!unknown.ok) assert.equal(unknown.status, 404)

  // Targeting an external account returns 404 (no existence or email leak).
  const external = await runAgentNotify(
    deps,
    admin,
    'tok_1',
    agentNotifyBody.parse({ userId: 'usr_external', message: 'Hi' }),
  )
  assert.equal(external.ok, false)
  if (!external.ok) {
    assert.equal(external.status, 404)
    assert.ok(!JSON.stringify(external).includes('carl@customer.example.com'))
  }

  // Suspended team member -> 400
  const suspended = await runAgentNotify(
    deps,
    admin,
    'tok_1',
    agentNotifyBody.parse({ userId: 'usr_suspended', message: 'Hi' }),
  )
  assert.equal(suspended.ok, false)
  if (!suspended.ok) {
    assert.equal(suspended.status, 400)
    assert.equal(suspended.code, 'user_suspended')
    assert.ok(!JSON.stringify(suspended).includes('sam@example.com'))
  }

  // Bot target -> 400
  const botTarget = await runAgentNotify(
    deps,
    admin,
    'tok_1',
    agentNotifyBody.parse({ userId: 'usr_bot', message: 'Hi' }),
  )
  assert.equal(botTarget.ok, false)
  if (!botTarget.ok) assert.equal(botTarget.status, 400)

  // Bot omitting userId -> 400 instructing to pass a teammate's userId
  const botSelf = await runAgentNotify(
    deps,
    { id: 'usr_bot', role: 'member', isGuest: false, name: 'Release Bot' },
    'tok_bot',
    agentNotifyBody.parse({ message: 'Done' }),
  )
  assert.equal(botSelf.ok, false)
  if (!botSelf.ok) assert.equal(botSelf.status, 400)
})

// ---------------------------------------------------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------------------------------------------------

test('rate limits cap both normal and urgent notifications and return 429 with retryAfter', async () => {
  const db = await database()
  await seedUsers(db)
  let clock = Date.UTC(2026, 11, 10, 12, 0)
  const { deps } = makeHarness(db, { now: () => clock })
  const admin = { id: 'usr_admin', role: 'admin', isGuest: false, name: 'Alice Admin' }

  // Urgent limit per token/target is 5 in 10 minutes.
  for (let i = 0; i < AGENT_NOTIFY_LIMITS.urgent.token.limit; i++) {
    const res = await runAgentNotify(
      deps,
      admin,
      'tok_burst',
      agentNotifyBody.parse({ userId: 'usr_member', message: `Urgent #${i}`, urgency: 'urgent' }),
    )
    assert.equal(res.ok, true, `urgent call ${i} should pass`)
  }
  const blockedUrgent = await runAgentNotify(
    deps,
    admin,
    'tok_burst',
    agentNotifyBody.parse({ userId: 'usr_member', message: 'One too many', urgency: 'urgent' }),
  )
  assert.equal(blockedUrgent.ok, false)
  if (!blockedUrgent.ok) {
    assert.equal(blockedUrgent.status, 429)
    assert.equal(blockedUrgent.code, 'rate_limited')
    assert.ok((blockedUrgent.retryAfter ?? 0) > 0)
  }

  // Normal notifications have their own separate window & limit (20 per 10 min per token).
  for (let i = 0; i < AGENT_NOTIFY_LIMITS.normal.token.limit; i++) {
    const res = await runAgentNotify(
      deps,
      admin,
      'tok_normal',
      agentNotifyBody.parse({ userId: 'usr_member', message: `FYI #${i}`, urgency: 'normal' }),
    )
    assert.equal(res.ok, true, `normal call ${i} should pass`)
  }
  const blockedNormal = await runAgentNotify(
    deps,
    admin,
    'tok_normal',
    agentNotifyBody.parse({ userId: 'usr_member', message: 'Flood', urgency: 'normal' }),
  )
  assert.equal(blockedNormal.ok, false)
  if (!blockedNormal.ok) assert.equal(blockedNormal.status, 429)

  // After the window passes, calls succeed again.
  clock += AGENT_NOTIFY_LIMITS.urgent.token.windowMs + 1000
  const recovered = await runAgentNotify(
    deps,
    admin,
    'tok_burst',
    agentNotifyBody.parse({ userId: 'usr_member', message: 'Recovered', urgency: 'urgent' }),
  )
  assert.equal(recovered.ok, true)
})

// ---------------------------------------------------------------------------------------------------------------------
// Scope, audit, MCP registration & instructions
// ---------------------------------------------------------------------------------------------------------------------

test('notifications:write scope is registered, audited safely, and exposed in registry & MCP instructions', () => {
  assert.ok((API_SCOPES as readonly string[]).includes('notifications:write'))

  // Audit action exists and strips message/title/email/secrets.
  assert.ok('agent.notify' in AUDIT_ACTIONS)
  const redacted = redactAuditData('agent.notify', {
    urgency: 'urgent',
    channels: ['in_app', 'telegram'],
    pageId: 'pg_01test',
    message: 'Secret customer detail',
    email: 'bob@example.com',
    botToken: '123:abc',
  })
  assert.deepEqual(redacted, { urgency: 'urgent', channels: ['in_app', 'telegram'], pageId: 'pg_01test' })

  // Verify registry registers POST /notifications with tool name `notify_user` and scope `notifications:write`.
  const registrySource = readFileSync(fileURLToPath(new URL('../server/v1/registry.ts', import.meta.url)), 'utf8')
  assert.match(registrySource, /path:\s*'\/notifications'/)
  assert.match(registrySource, /name:\s*'notify_user'/)
  assert.match(registrySource, /scope:\s*'notifications:write'/)

  // Verify MCP server filters tools by `endpoint.scope` and documents `notify_user` (`normal` vs `urgent`).
  const mcpSource = readFileSync(fileURLToPath(new URL('../server/routes/mcp.ts', import.meta.url)), 'utf8')
  assert.match(mcpSource, /if \(endpoint\.scope && !scopes\.has\(endpoint\.scope\)\) continue/)
  assert.match(mcpSource, /notify_user/)
  assert.match(mcpSource, /"normal"/)
  assert.match(mcpSource, /"urgent"/)

  // Verify PAT/OAuth scope UI includes `notifications:write`.
  const scopesUiSource = readFileSync(fileURLToPath(new URL('../app/utils/scopes.ts', import.meta.url)), 'utf8')
  assert.match(scopesUiSource, /notifications:write/)
})
