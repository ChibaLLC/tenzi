import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import AxeBuilder from '@axe-core/playwright'
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { authFile, call } from '../helpers'

/**
 * The chat bubble on another website (rfcs/0006-website-chat.md): a real second site, on another origin, with a strict
 * Content-Security-Policy of its own. An admin lists it, a visitor chats there, the team answers in Chats.
 */
test.describe.configure({ mode: 'serial' })

const stamp = Date.now().toString(36)
let website: Server
let site = ''
let admin: BrowserContext
let visitor: BrowserContext
let page: Page

const bubble = (on: Page) => on.getByRole('button', { name: /^Chat with support/ })
const chat = (on: Page) => on.frameLocator('iframe[title^="Chat with"]')

test.beforeAll(async ({ browser, baseURL }) => {
  website = createServer((_, response) => {
    response.setHeader('content-type', 'text/html')
    response.setHeader(
      'content-security-policy',
      `default-src 'none'; script-src ${baseURL}; connect-src ${baseURL}; frame-src ${baseURL}`,
    )
    response.end(
      `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Shop</title><body><main><h1>Shop</h1><a href="#">Prices</a></main><script async src="${baseURL}/chat-widget.js"></script></body></html>`,
    )
  })
  await new Promise<void>((resolve) => website.listen(0, '127.0.0.1', resolve))
  // `localhost`, not 127.0.0.1: another site for the browser, so Tenzi's cookies are third-party there.
  site = `http://localhost:${(website.address() as AddressInfo).port}`
  admin = await browser.newContext({ storageState: authFile('admin') })
  visitor = await browser.newContext()
  // An address of its own, so the limits on chats aren't shared with the other specs. Only on the chat's own calls:
  // an extra header on a cross-origin request would make the browser ask first (CORS).
  await visitor.route(`${baseURL}/api/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': '203.0.113.61' } }),
  )
  page = await visitor.newPage()
})
test.afterAll(async () => {
  await admin?.close()
  await visitor?.close()
  await new Promise((resolve) => website?.close(resolve))
})

test('a website that isn’t listed gets no button and can’t frame the chat', async ({ baseURL }) => {
  const refused = page.waitForEvent('console', (message) => message.text().includes('[Tenzi chat]'))
  await page.goto(site)
  expect((await refused).text()).toContain(site)
  await expect(bubble(page)).toHaveCount(0)
  expect((await page.request.get(`${baseURL}/embed/chat`)).status()).toBe(404)
  // A refusal leaves nothing behind either.
  expect(await visitor.cookies()).toEqual([])
})

test('an admin turns it on and copies the snippet', async ({ baseURL, request }) => {
  const settings = await admin.newPage()
  await settings.goto('/settings/website-chat')
  const toggle = settings.getByRole('switch', { name: 'Show the chat on your website' })
  await expect(async () => {
    if (!(await toggle.isChecked())) await toggle.click()
    await expect(settings.getByText('Add the website the chat goes on.')).toBeVisible({ timeout: 1000 })
  }).toPass()
  await settings.getByLabel('Websites').fill('not a site')
  await expect(settings.getByText('“not a site” isn’t a website address.')).toBeVisible()
  await expect(settings.getByRole('button', { name: 'Save' })).toBeDisabled()
  await settings.getByLabel('Websites').fill(site)
  await settings.getByRole('button', { name: 'Save' }).click()
  await expect(settings.getByText(`<script async src="${baseURL}/chat-widget.js"></script>`)).toBeVisible()
  await settings.close()

  // Not `page.request`: its answers would leave cookies in the visitor's browser.
  const framed = await request.get(`${baseURL}/embed/chat`)
  expect(framed.headers()['content-security-policy']).toContain(`frame-ancestors 'self' ${site}`)
  const config = await request.get(`${baseURL}/embed/config`, { headers: { origin: site } })
  expect(config.headers()['access-control-allow-origin']).toBe(site)
  expect(config.headers()['set-cookie']).toBeUndefined()
  // Every other page still refuses to be framed.
  const home = await request.get(`${baseURL}/auth/login`)
  expect(home.headers()['content-security-policy']).toMatch(/frame-ancestors 'self'(;|$)/)
})

test('a visitor opens it with the keyboard and starts a chat', async () => {
  await page.goto(site)
  await expect(bubble(page)).toBeVisible()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(bubble(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(chat(page).getByText('How can we help?')).toBeVisible()

  // Escape closes it and gives the focus back.
  await chat(page).getByRole('textbox', { name: 'Message' }).press('Escape')
  await expect(page.locator('iframe[title^="Chat with"]')).toBeHidden()
  await expect(bubble(page)).toBeFocused()
  await page.keyboard.press('Enter')

  await chat(page).getByRole('textbox', { name: 'Subject' }).fill(`Shop question ${stamp}`)
  const message = chat(page).getByRole('textbox', { name: 'Message' })
  await message.fill('Do you ship to Kisumu?')
  const first = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/conversations'))
  await message.press('Enter')
  // Cloudflare drops empty headers, so a visitor without a token yet must still send something.
  expect((await first).headers()['x-tenzi-visitor']).toBeTruthy()
  await expect(chat(page).getByText('Do you ship to Kisumu?')).toBeVisible()
  // The visitor is known by a token in the iframe, never by a cookie.
  expect(await visitor.cookies()).toEqual([])
})

test('files open in the chat without a session', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  await chat(page)
    .locator('input[type=file]')
    .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png })
  await chat(page).getByRole('button', { name: 'Send' }).click()
  const picture = chat(page).getByRole('img', { name: 'receipt.png' })
  await expect(picture).toBeVisible()
  await expect.poll(() => picture.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1)
})

test('the team answers in Chats; an unread reply shows on the button, a note doesn’t', async ({ baseURL }) => {
  const list = await (await admin.request.get('/api/conversations')).json()
  const { id } = list.items.find((c: { subject: string }) => c.subject === `Shop question ${stamp}`)
  await page.getByRole('button', { name: 'Close chat' }).click()

  const say = (body: string, internal: boolean) =>
    admin.request.post(`/api/conversations/${id}/messages`, {
      headers: { origin: new URL(baseURL!).origin },
      multipart: { body, internal: String(internal) },
    })
  expect((await say('Ask Jane about Kisumu', true)).ok()).toBe(true)
  expect((await say('Yes, in two days', false)).ok()).toBe(true)
  await expect(page.getByRole('button', { name: 'Chat with support, 1 unread' })).toBeVisible({ timeout: 30_000 })

  // Coming back later, on another page load, the conversation is still there.
  await page.reload()
  const unread = page.getByRole('button', { name: 'Chat with support, 1 unread' })
  await expect(unread).toBeVisible({ timeout: 30_000 })
  await unread.click()
  await expect(chat(page).getByText('Yes, in two days')).toBeVisible()
  await expect(chat(page).getByText('Ask Jane about Kisumu')).toHaveCount(0)
})

test('the token reaches chats only, and a teammate’s session never shows in the bubble', async ({
  browser,
  baseURL,
}) => {
  const token = await page
    .frames()
    .find((frame) => frame.url().includes('/embed/chat'))!
    .evaluate(() => localStorage.getItem('tenzi-visitor')!)
  const as = (path: string, value = token) =>
    page.request.get(`${baseURL}${path}`, { headers: { 'x-tenzi-visitor': value } })
  expect((await (await as('/api/conversations')).json()).total).toBe(1)
  expect((await as('/api/account')).status()).toBe(404)
  expect((await as('/api/tickets')).status()).toBe(404)
  expect((await (await as('/api/conversations', `${token.slice(0, -4)}AAAA`)).json()).total).toBe(0)

  // Signed in to Tenzi in this browser: the bubble still shows a new visitor's start screen.
  const team = await browser.newContext({ storageState: authFile('admin') })
  const theirs = await team.newPage()
  await theirs.goto(site)
  await bubble(theirs).click()
  await expect(chat(theirs).getByText('No account needed.')).toBeVisible()
  // …and they are still signed in to Tenzi afterwards.
  expect((await call(team.request, baseURL!, 'GET', '/api/account')).ok()).toBe(true)
  await team.close()
})

test('it fills a phone’s screen and has no accessibility problems', async ({ browser }) => {
  const phone = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } })
  const small = await phone.newPage()
  await small.goto(site)
  await bubble(small).tap()
  await expect(chat(small).getByText('How can we help?')).toBeVisible()
  const box = await small.locator('iframe[title^="Chat with"]').boundingBox()
  expect(box).toEqual({ x: 0, y: 0, width: 390, height: 844 })
  const { violations } = await new AxeBuilder({ page: small }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([])
  await chat(small).getByRole('button', { name: 'Close chat' }).tap()
  await expect(small.locator('iframe[title^="Chat with"]')).toBeHidden()
  await phone.close()
})

test('it keeps to the appearance an admin chose, whatever the visitor’s device uses', async ({ browser, baseURL }) => {
  for (const [theme, colorScheme, dark] of [
    ['dark', 'light', true],
    ['light', 'dark', false],
    ['system', 'dark', true],
  ] as const) {
    const context = await browser.newContext({ colorScheme })
    const embed = await context.newPage()
    await embed.goto(`${baseURL}/embed/chat?theme=${theme}`)
    await expect(embed.locator('html')).toHaveClass(dark ? /\bdark\b/ : /\blight\b/)
    await context.close()
  }
})

test('turned off, it disappears', async ({ baseURL }) => {
  const off = await admin.request.put('/api/settings/website-chat', {
    headers: { origin: new URL(baseURL!).origin },
    data: { enabled: false, sites: [site], position: 'right', theme: 'system' },
  })
  expect(off.ok()).toBe(true)
  await page.goto(site)
  await expect(page.getByRole('heading', { name: 'Shop' })).toBeVisible()
  await expect(bubble(page)).toHaveCount(0)
})
