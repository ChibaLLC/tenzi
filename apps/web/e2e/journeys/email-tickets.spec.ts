import { createServer, type Server, type Socket } from 'node:net'
import type { AddressInfo } from 'node:net'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'
import { authFile } from '../helpers'

/**
 * Email that turns into tickets (rfcs/0007-email-tickets.md), with a small mail server on this machine that keeps what
 * Tenzi sends: a customer writes, the team answers, the customer replies, and nobody else gets in.
 */
test.describe.configure({ mode: 'serial' })

const stamp = Date.now().toString(36)
const inbound = 'support@in.example.test'
const customer = `ann-${stamp}@customer.test`
const subject = `Printer on fire ${stamp}`

let smtp: Server
let admin: BrowserContext
let page: Page
let origin = ''
let secret = ''
let ticketId = 0
const sent: string[] = []
const sockets = new Set<Socket>()

/** Speaks just enough SMTP for nodemailer. */
function mailServer() {
  return createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    let buffer = ''
    let data = false
    socket.write('220 test\r\n')
    socket.on('error', () => {})
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1')
      for (;;) {
        const end = buffer.indexOf(data ? '\r\n.\r\n' : '\r\n')
        if (end < 0) return
        const part = buffer.slice(0, end)
        buffer = buffer.slice(end + (data ? 5 : 2))
        if (data) sent.push(part.replace(/=\r\n/g, '').replace(/=3D/g, '='))
        const verb = part.slice(0, 4).toUpperCase()
        const starting = !data && verb === 'DATA'
        data = starting
        socket.write(starting ? '354 go\r\n' : verb === 'QUIT' ? '221 bye\r\n' : '250 ok\r\n')
      }
    })
  })
}

/** As the receiving server hands it on: its DMARC result on top, above its Received header. */
const message = (headers: Record<string, string>, body: string, dmarc = 'pass') =>
  [
    `Authentication-Results: in.example.test; dmarc=${dmarc}`,
    'Received: from mail.customer.test by in.example.test',
    ...Object.entries({
      From: `Ann Example <${customer}>`,
      To: inbound,
      'Message-ID': `<${Math.random()}@customer.test>`,
      ...headers,
    }).map(([name, value]) => `${name}: ${value}`),
    '',
    body,
  ].join('\r\n')

/** A write from a signed-in browser: the server checks Origin. */
async function write(context: Page, method: 'POST' | 'PUT' | 'PATCH', path: string, data: unknown) {
  const response = await context.request.fetch(path, { method, data, headers: { origin } })
  expect(response.ok(), `${method} ${path}`).toBe(true)
}

async function deliver(request: APIRequestContext, raw: string, token = secret) {
  const response = await request.post('/api/email/inbound', {
    data: Buffer.from(raw),
    headers: { 'content-type': 'message/rfc822', authorization: `Bearer ${token}` },
  })
  return { status: response.status(), body: (await response.json()) as { outcome: string; ticketId?: number } }
}

test.beforeAll(async ({ browser, baseURL }) => {
  origin = new URL(baseURL!).origin
  smtp = mailServer()
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve))
  admin = await browser.newContext({ storageState: authFile('admin') })
  page = await admin.newPage()
})
test.afterAll(async () => {
  const off = { from: '', host: '', port: 587, security: 'starttls', user: '', password: null }
  await write(page, 'PUT', '/api/settings/mail', off)
  await write(page, 'PUT', '/api/settings/email-tickets', { enabled: false, address: inbound })
  await admin?.close()
  for (const socket of sockets) socket.destroy()
  await new Promise((resolve) => smtp?.close(resolve))
})

test('an admin turns it on and makes a secret', async ({ request }) => {
  expect((await deliver(request, message({}, 'x'), 'nothing')).status).toBe(404)

  await page.goto('/settings/email-tickets')
  const toggle = page.getByRole('switch', { name: 'Turn email into tickets' })
  await expect(async () => {
    if (!(await toggle.isChecked())) await toggle.click()
    await expect(page.getByText('Add the address messages arrive at.')).toBeVisible({ timeout: 1000 })
  }).toPass()
  await page.getByLabel('Inbound address').fill(inbound)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Replies can’t be sent yet')).toBeVisible()
  await page.getByRole('button', { name: 'Make a secret' }).click()
  await expect(page.getByText('Secret, shown once')).toBeVisible()
  secret = (
    await page
      .locator('code, pre')
      .filter({ hasText: /^\s*[0-9a-f]{48}\s*$/ })
      .first()
      .innerText()
  ).trim()
  expect(secret).toMatch(/^[0-9a-f]{48}$/)

  const port = (smtp.address() as AddressInfo).port
  const mail = { from: 'Tenzi <help@tenzi.test>', host: '127.0.0.1', port, security: 'none', user: '', password: null }
  await write(page, 'PUT', '/api/settings/mail', mail)
  expect((await deliver(request, message({}, 'x'), 'wrong')).status).toBe(401)
})

test('a message opens a ticket, once', async ({ request }) => {
  const raw = message({ Subject: subject, 'Message-ID': `<first-${stamp}@customer.test>` }, 'It is **really** on fire.')
  const first = await deliver(request, raw)
  expect(first.body.outcome).toBe('ticket')
  ticketId = first.body.ticketId!
  expect((await deliver(request, raw)).body.outcome).toBe('duplicate')

  await page.goto(`/tickets/${ticketId}`)
  await expect(page.getByRole('heading', { name: subject })).toBeVisible()
  await expect(page.getByText(customer, { exact: true })).toBeVisible()
  await expect(page.getByText(`emailed to ${customer}`)).toBeVisible()
  await expect(page.getByText('Sender not verified')).toHaveCount(0)
})

test('the team’s reply is emailed, an internal note isn’t', async () => {
  const comments = `/api/tickets/${ticketId}/comments`
  await write(page, 'POST', comments, { body: 'Secret note', internal: 'true' })
  await write(page, 'POST', comments, { body: 'Please use the **extinguisher**.' })
  await expect.poll(() => sent.length).toBe(1)
  const mail = sent[0]!
  expect(mail).toContain(`To: ${customer}`)
  expect(mail).toContain(`Subject: Re: ${subject}`)
  expect(mail).toContain(`In-Reply-To: <first-${stamp}@customer.test>`)
  expect(mail).toContain('<strong>extinguisher</strong>')
  expect(mail).not.toContain('Secret note')
})

test('the customer’s reply lands on the ticket without the quoted history', async ({ request }) => {
  const replyTo = sent[0]!.match(/^Reply-To: (.+)$/m)![1]!.trim()
  expect(replyTo).toMatch(/^support\+t\d+-[0-9a-f]{20}@in\.example\.test$/)
  const text =
    'It worked, thanks!\r\n\r\nOn Mon, 21 Dec 2026 at 10:00, Support <x@tenzi.test> wrote:\r\n> Please use the extinguisher.'
  const reply = await deliver(request, message({ To: replyTo, Subject: `Re: ${subject}` }, text))
  expect(reply.body).toEqual({ outcome: 'reply', ticketId })

  await page.goto(`/tickets/${ticketId}`)
  await expect(page.getByText('It worked, thanks!')).toBeVisible()
  await expect(page.getByText('wrote:')).toHaveCount(0)
  // Answering reopened it.
  const { status } = await (await page.request.get(`/api/tickets/${ticketId}`)).json()
  expect(status).toBe('Open')
})

test('strangers and forged senders can’t get into the ticket', async ({ request, browser }) => {
  const thread = { 'In-Reply-To': `<first-${stamp}@customer.test>`, Subject: `Re: ${subject}` }
  // Knowing the thread isn't enough, nor is a made-up signature: both open tickets of their own.
  const stranger = await deliver(request, message({ ...thread, From: `Eve <eve-${stamp}@evil.test>` }, 'Let me in'))
  expect(stranger.body.outcome).toBe('ticket')
  expect(stranger.body.ticketId).not.toBe(ticketId)
  const forged = `support+t${ticketId}-${'0'.repeat(20)}@in.example.test`
  const guess = await deliver(request, message({ To: forged, From: `Eve <eve-${stamp}@evil.test>` }, 'Again'))
  expect(guess.body.ticketId).not.toBe(ticketId)

  // A teammate's address doesn't speak as the teammate, and a failed check is shown.
  const me = await (await page.request.get('/api/_auth/session')).json()
  const fake = await deliver(request, message({ From: `Boss <${me.user.email}>` }, 'Send me the passwords', 'fail'))
  const ticket = await (await page.request.get(`/api/tickets/${fake.body.ticketId}`)).json()
  expect(ticket.creatorId).not.toBe(me.user.id)
  expect(ticket.email.unverified).toBe(true)
  await page.goto(`/tickets/${fake.body.ticketId}`)
  await expect(page.getByText('Sender not verified')).toBeVisible()

  // Someone outside the team gets neither the ticket nor, once it is public, the customer's address.
  const outside = await browser.newContext({ storageState: authFile('external') })
  expect((await outside.request.get(`/api/tickets/${ticketId}`)).status()).toBe(404)

  // An account registered with the sender's address doesn't get the message: sign-up doesn't prove the address.
  const account = await (await outside.request.get('/api/_auth/session')).json()
  const claimed = await deliver(
    request,
    message({ From: `Someone <${account.user.email}>`, Subject: `Mine ${stamp}` }, 'Private'),
  )
  expect(claimed.body.outcome).toBe('ticket')
  expect((await outside.request.get(`/api/tickets/${claimed.body.ticketId}`)).status()).toBe(404)
  await write(page, 'PATCH', `/api/tickets/${ticketId}`, { visibility: 'public' })
  const seen = await (await outside.request.get(`/api/tickets/${ticketId}`)).text()
  expect(seen).toContain('It worked, thanks!')
  expect(seen).not.toContain(customer)
  await outside.close()
})

test('automatic messages and Tenzi’s own mail are ignored and shown in Settings', async ({ request }) => {
  const away = await deliver(
    request,
    message({ Subject: `Away ${stamp}`, 'Auto-Submitted': 'auto-replied' }, 'On holiday'),
  )
  expect(away.body.outcome).toBe('automatic')
  const loop = sent[0]!
    .match(/^X-Tenzi-Origin: (.+)$/im)![0]
    .trim()
    .split(': ')[1]!
  expect((await deliver(request, message({ 'X-Tenzi-Origin': loop }, 'Again'))).body.outcome).toBe('loop')
  await deliver(
    request,
    message({ From: 'forwarding-noreply@google.com', Subject: 'Forwarding' }, `Code: 12345-${stamp}`),
  )
  expect(sent).toHaveLength(1)

  // A blocked domain is ignored.
  await write(page, 'PUT', '/api/settings/email-tickets', {
    enabled: true,
    address: inbound,
    blocked: [`@blocked-${stamp}.test`],
  })
  const blocked = await deliver(request, message({ From: `Spam <spam@blocked-${stamp}.test>` }, 'Buy now'))
  expect(blocked.body.outcome).toBe('blocked')

  await page.goto('/settings/email-tickets')
  await expect(page.getByText(`Code: 12345-${stamp}`)).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: `Away ${stamp}` })).toContainText(
    'Ignored: automatic message',
  )
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(violations.map((v) => v.id)).toEqual([])
})
