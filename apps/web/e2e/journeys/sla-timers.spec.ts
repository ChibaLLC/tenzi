import { expect, test, type BrowserContext } from '@playwright/test'
import { call, roleContexts, type Role } from '../helpers'

/**
 * SLA timers (rfcs/0009-sla-timers.md): an admin sets targets, a customer's ticket gets its timers, they follow the
 * conversation, the team is warned in time, and the customer never sees any of it.
 */
test.describe.configure({ mode: 'serial' })

const stamp = Date.now().toString(36)
let roles: Record<Role, BrowserContext>
let origin = ''
let customerId = ''
const tickets: Record<string, number> = {}

const day = { from: 0, to: 1440 }
const always = (firstReply: number, resolution: number) => ({ firstReply, resolution, aroundTheClock: true })
const settings = {
  enabled: true,
  timeZone: 'Africa/Nairobi',
  hours: [day, day, day, day, day, null, null],
  targets: { Default: always(480, 2400), Urgent: always(120, 960), Emergency: always(1, 240) },
}

// Filed by the team for the customer: a customer may only open a few tickets an hour, and other journeys need those.
async function open(name: string, urgency: string) {
  const response = await roles.member.request.post('/api/tickets', {
    headers: { origin },
    multipart: { title: `${name} ${stamp}`, info: 'Help', urgency, requesterId: customerId },
  })
  expect(response.ok()).toBe(true)
  tickets[name] = ((await response.json()) as { id: number }).id
  return tickets[name]!
}
const reply = (context: BrowserContext, id: number, body: string, internal = false) =>
  context.request.post(`/api/tickets/${id}/comments`, {
    headers: { origin },
    multipart: { body, internal: String(internal) },
  })
async function timers(id: number) {
  const ticket = await (await call(roles.member.request, origin, 'GET', `/api/tickets/${id}`)).json()
  return Object.fromEntries((ticket.sla as { timer: string; state: string }[]).map((t) => [t.timer, t.state]))
}

test.beforeAll(async ({ browser, baseURL }) => {
  origin = new URL(baseURL!).origin
  roles = await roleContexts(browser)
  customerId = (await (await call(roles.external.request, origin, 'GET', '/api/account')).json()).user.id
})
test.afterAll(async () => {
  await roles.admin.request.put('/api/settings/sla', { headers: { origin }, data: { ...settings, enabled: false } })
  for (const context of Object.values(roles)) await context.close()
})

test('an admin turns the timers on', async () => {
  const before = await open('Before', 'Default')
  const page = await roles.admin.newPage()
  await page.goto('/settings/sla')
  const toggle = page.getByRole('switch', { name: 'Use SLA timers' })
  await expect(async () => {
    if (!(await toggle.isChecked())) await toggle.click()
    await expect(page.getByRole('heading', { name: 'Business hours' })).toBeVisible({ timeout: 1000 })
  }).toPass()
  await page.getByRole('switch', { name: 'Friday' }).click()
  await page.getByRole('group', { name: 'Urgent' }).getByRole('combobox', { name: 'First reply' }).click()
  await page.getByRole('option', { name: '4 hours', exact: true }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('SLA timers saved', { exact: true }).first()).toBeVisible()
  const saved = await (await call(roles.admin.request, origin, 'GET', '/api/settings/sla')).json()
  expect(saved.hours[4]).toBeNull()
  expect(saved.targets.Urgent.firstReply).toBe(240)
  await page.close()

  // Tickets from before have no timers.
  expect(await timers(before)).toEqual({})
  const put = (data: unknown, who: Role = 'admin') =>
    roles[who].request.put('/api/settings/sla', { headers: { origin }, data })
  expect((await put({ ...settings, hours: Array(7).fill(null) })).status()).toBe(400)
  expect((await put({ ...settings, timeZone: 'Mars/Base' })).status()).toBe(400)
  expect((await put(settings, 'member')).status()).toBe(403)
  expect((await put(settings)).ok()).toBe(true)
})

test('phones: the time zone shortcut is tall enough to tap', async () => {
  const page = await roles.admin.newPage()
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/settings/sla')
  // Offered when the browser's time zone isn't the one saved (Africa/Nairobi).
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  test.skip(zone === settings.timeZone, 'The browser is in the saved time zone')
  const button = page.getByRole('button', { name: `Use ${zone}` })
  await expect(button).toBeVisible()
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await page.close()
})

test('the timers follow the conversation', async () => {
  const id = await open('Followed', 'Default')
  await expect.poll(() => timers(id)).toEqual({ first_reply: 'running', resolution: 'running' })
  // An internal note is not an answer.
  await reply(roles.member, id, 'Looking into it', true)
  await reply(roles.member, id, 'Which printer is it?')
  await expect.poll(() => timers(id)).toEqual({ first_reply: 'met', resolution: 'paused' })
  await reply(roles.external, id, 'The big one')
  await expect.poll(() => timers(id)).toEqual({ first_reply: 'met', resolution: 'running' })

  const page = await roles.member.newPage()
  // The page may still be loading once its text shows: updates arrive only after its live connection says hello.
  const live = page.waitForEvent('websocket').then((socket) => socket.waitForEvent('framereceived'))
  await page.goto(`/tickets/${id}`)
  await expect(page.getByText('First reply on time')).toBeVisible()
  await live
  await expect(page.getByText(/^Resolution due in 1d 1\dh$/)).toBeVisible()
  // It changes while the page is open.
  await call(roles.admin.request, origin, 'PATCH', `/api/tickets/${id}`, { status: 'Resolved' })
  await expect(page.getByText('Resolution on time')).toBeVisible()
  await page.close()
})

test('the team sees them in the list; the customer nowhere', async () => {
  await open('Listed', 'Urgent')
  const page = await roles.member.newPage()
  await page.goto(`/tickets?q=${stamp}`)
  await expect(
    page
      .getByRole('row', { name: new RegExp(`Listed ${stamp}`) })
      .getByText(/First reply due in 1h 5\dm|First reply due in 2h/),
  ).toBeVisible()
  await page.close()

  const id = tickets.Listed!
  for (const path of [`/api/tickets/${id}`, `/api/tickets?q=${stamp}`]) {
    const text = await (await call(roles.external.request, origin, 'GET', path)).text()
    expect(text).toContain(stamp)
    expect(text).not.toMatch(/"sla"|dueAt|first_reply/)
  }
  const customer = await roles.external.newPage()
  await customer.goto(`/tickets/${id}`)
  await expect(customer.getByText(`Listed ${stamp}`).first()).toBeVisible()
  await expect(customer.getByText(/First reply|Resolution/)).toHaveCount(0)
  await customer.close()
})

test('the assignee is warned before a target is missed, an automation runs, and the customer hears nothing', async () => {
  // The job runs every minute; the target is one minute.
  test.setTimeout(200_000)
  const member = (await (await call(roles.member.request, origin, 'GET', '/api/account')).json()).user
  const rule = {
    name: `Late ${stamp}`,
    trigger: 'ticket.sla.missed',
    conditions: [{ field: 'timer', op: 'equals', value: 'first_reply' }],
    actions: [{ type: 'ticket.comment', body: 'Automation noticed', internal: true }],
  }
  const made = await call(roles.admin.request, origin, 'POST', '/api/settings/automations', rule)
  expect(made.ok()).toBe(true)
  const id = await open('Late', 'Emergency')
  await call(roles.admin.request, origin, 'PATCH', `/api/tickets/${id}`, { assigneeId: member.id })

  const news = async (role: Role) =>
    JSON.stringify(await (await call(roles[role].request, origin, 'GET', '/api/notifications')).json())
  await expect
    .poll(() => news('member'), { timeout: 150_000, intervals: [3000] })
    .toMatch(new RegExp(`First reply late: [^"]*\\\\?"?Late ${stamp}|First reply late: .Late ${stamp}`))
  expect(await timers(id)).toMatchObject({ first_reply: 'late' })
  expect(await news('external')).not.toContain('First reply late')
  await expect
    .poll(async () => (await call(roles.member.request, origin, 'GET', `/api/tickets/${id}`)).text(), {
      timeout: 15_000,
    })
    .toContain('Automation noticed')
})
