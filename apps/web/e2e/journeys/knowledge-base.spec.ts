import AxeBuilder from '@axe-core/playwright'
import { devices, expect, test, type Page } from '@playwright/test'
import { authFile, call, roleContexts } from '../helpers'

/**
 * The knowledge base (rfcs/0008-knowledge-base.md): a member writes and publishes an article, a visitor finds it, and
 * nothing that wasn't published leaves the team.
 */
test.describe.configure({ mode: 'serial' })

const stamp = Date.now().toString(36)
const title = `Refund a parking ticket ${stamp}`
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
let id = 0
let publicPath = ''

const editor = (page: Page) => page.getByRole('textbox', { name: 'Text' })
const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible()

/** Goes to a page and waits until it listens: a click before that is lost. */
async function visit(page: Page, path: string) {
  await page.goto(path)
  await page.waitForFunction(
    () => (window as { useNuxtApp?: () => { isHydrating: boolean } }).useNuxtApp?.().isHydrating === false,
  )
}
async function choose(page: Page, action: string) {
  await page.getByRole('button', { name: 'Article actions' }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

test('a member writes an article with the slash menu, a mention and a picture', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ storageState: authFile('member') })
  const page = await context.newPage()
  await visit(page, '/articles')
  await page.getByRole('button', { name: 'New article' }).first().click()
  await page.waitForURL(/\/articles\/\d+$/)
  id = Number(page.url().split('/').pop())

  // Opening an article isn't a change.
  await saved(page)
  await page.getByRole('textbox', { name: 'Title' }).fill(title)
  await page.getByRole('textbox', { name: 'Title' }).press('Enter')
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type('Drivers get their money back within a day.')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/head')
  await page.getByRole('option', { name: 'Heading', exact: true }).click()
  await page.keyboard.type('Before you start')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Ask @e2eadm')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await page.keyboard.type('first.')

  await page.keyboard.press('Enter')
  await page.keyboard.type('/image')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('option', { name: 'Image or file' }).click()
  await (await chooser).setFiles({ name: 'receipt (1).png', mimeType: 'image/png', buffer: PIXEL })
  await expect(editor(page).locator('img')).toHaveAttribute('src', /\/files\/\d+\//)
  await saved(page)

  const article = await (await call(context.request, baseURL!, 'GET', `/api/articles/${id}`)).json()
  expect(article.title).toBe(title)
  expect(article.body).toContain('Drivers get their money back within a day.')
  expect(article.body).toContain('## Before you start')
  expect(article.body).toMatch(/Ask @e2eadmin first\./)
  expect(article.body).toMatch(/!\[receipt \(1\)\.png\]\(\/files\/\d+\/[^)\s]+\)/)
  expect(article.published).toBe(false)

  // What was saved comes back the same, and opening it again changes nothing.
  await page.reload()
  await expect(editor(page).getByRole('heading', { name: 'Before you start' })).toBeVisible()
  await page.waitForTimeout(1500)
  const again = await (await call(context.request, baseURL!, 'GET', `/api/articles/${id}`)).json()
  expect(again.revision).toBe(article.revision)

  const axe = await new AxeBuilder({ page })
    .include('main, [id="dashboard-panel-articles"]')
    .analyze()
    .catch(() => null)
  expect(axe?.violations.filter((v) => v.impact === 'critical') ?? []).toEqual([])
  await context.close()
})

test('the person mentioned hears about it, once', async ({ browser, baseURL }) => {
  const admin = await browser.newContext({ storageState: authFile('admin') })
  const list = await (await call(admin.request, baseURL!, 'GET', '/api/notifications')).json()
  const mine = JSON.stringify(list).split(`/articles/${id}`).length - 1
  expect(mine).toBe(1)
  // Home leads there too.
  const queue = await (await call(admin.request, baseURL!, 'GET', '/api/me/queue')).text()
  expect(queue).toContain(`"to":"/articles/${id}`)
  // Other journeys count what waits for the admin.
  await call(admin.request, baseURL!, 'POST', '/api/notifications/read-all')
  await admin.close()
})

test('nobody outside the team sees a draft', async ({ browser, baseURL }) => {
  const roles = await roleContexts(browser)
  const visitor = await browser.newContext()
  const article = await (await call(roles.member.request, baseURL!, 'GET', `/api/articles/${id}`)).json()
  const file = article.body.match(/\/files\/[^)]+/)[0]
  for (const context of [roles.external, visitor]) {
    expect((await call(context.request, baseURL!, 'GET', '/api/articles')).status()).toBeGreaterThanOrEqual(401)
    expect((await call(context.request, baseURL!, 'GET', `/api/articles/${id}`)).status()).toBeGreaterThanOrEqual(401)
    expect((await call(context.request, baseURL!, 'GET', `/api/public/articles/${id}`)).status()).toBe(404)
    expect((await call(context.request, baseURL!, 'GET', file)).status()).toBe(404)
    const all = await (await call(context.request, baseURL!, 'GET', '/api/public/articles')).text()
    expect(all).not.toContain(stamp)
    const found = await (await call(context.request, baseURL!, 'GET', `/api/public/articles?q=${stamp}`)).json()
    expect(found).toEqual([])
  }
  // Viewers read, and change nothing.
  expect((await call(roles.viewer.request, baseURL!, 'GET', `/api/articles/${id}`)).status()).toBe(200)
  for (const [method, path, data] of [
    ['POST', '/api/articles', { title: 'No' }],
    ['PATCH', `/api/articles/${id}`, { title: 'No', body: 'No', revision: article.revision }],
    ['POST', `/api/articles/${id}/publish`, { published: true, revision: article.revision }],
    ['POST', `/api/articles/${id}/move`, { parentId: null, index: 0 }],
  ] as const) {
    expect((await call(roles.viewer.request, baseURL!, method, path, data)).status()).toBe(403)
  }
  for (const context of [...Object.values(roles), visitor]) await context.close()
})

test('a visitor finds the published article, without the edits made since', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ storageState: authFile('member') })
  const page = await context.newPage()
  await visit(page, `/articles/${id}`)
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('Published', { exact: true })).toBeVisible()
  publicPath = (await (await call(context.request, baseURL!, 'GET', `/api/articles/${id}`)).json()).publicPath

  await editor(page).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Not for customers yet.')
  await expect(page.getByRole('button', { name: 'Publish changes' })).toBeVisible()
  await saved(page)

  const visitor = await browser.newContext({ ...devices['Pixel 7'] })
  const reader = await visitor.newPage()
  await reader.goto('/help')
  await reader.getByRole('textbox', { name: 'Search articles' }).fill(`parking ${stamp}`)
  await reader.getByRole('link', { name: title }).click()
  await expect(reader.getByRole('heading', { level: 1, name: title })).toBeVisible()
  await expect(reader.getByText('Drivers get their money back within a day.')).toBeVisible()
  await expect(reader.getByText('Not for customers yet.')).toHaveCount(0)
  await expect(reader.locator('article img')).toHaveJSProperty('naturalWidth', 1)
  const answer = await (await call(visitor.request, baseURL!, 'GET', `/api/public/articles/${id}`)).text()
  expect(answer).not.toContain('Not for customers yet.')
  expect(answer).not.toContain('e2e_member')
  const results = await new AxeBuilder({ page: reader }).include('article').analyze()
  expect(results.violations).toEqual([])

  // An address made before the title changed still leads here.
  await reader.goto(`/help/an-older-title-${id}`)
  await expect(reader).toHaveURL(new RegExp(`${publicPath}$`))

  // It is offered to somebody about to ask.
  await reader.goto('/tickets/new')
  await reader.getByRole('textbox', { name: /^Title/ }).fill('How do I refund a parking ticket?')
  await expect(reader.getByRole('link', { name: title })).toBeVisible()
  await visitor.close()
  await context.close()
})

test('opening an article changes nothing, whatever is in it', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ storageState: authFile('member') })
  const page = await context.newPage()
  const saves: string[] = []
  page.on('request', (request) => request.method() === 'PATCH' && saves.push(request.url()))
  const make = async (name: string, body: string) => {
    const made = await (await call(context.request, baseURL!, 'POST', '/api/articles', { title: name })).json()
    const change = { title: name, body, revision: made.revision }
    expect((await call(context.request, baseURL!, 'PATCH', `/api/articles/${made.id}`, change)).ok()).toBe(true)
    return made.id as number
  }
  const read = async (id: number) =>
    (await (await call(context.request, baseURL!, 'GET', `/api/articles/${id}`)).json()).body as string

  // Lists and quotes that the editor would write differently.
  const lists = '* one\n* two\n\n> Quote'
  const first = await make(`Lists ${stamp}`, lists)
  await visit(page, `/articles/${first}`)
  await expect(editor(page)).toContainText('Quote')
  await page.waitForTimeout(2500)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect(saves).toEqual([])
  expect(await read(first)).toBe(lists)

  // A table, which the editor can't show: the text is edited as it is.
  const table = 'Prices\n\n| Plan | Price |\n| --- | --- |\n| Small | 5 |'
  const second = await make(`Table ${stamp}`, table)
  await visit(page, `/articles/${second}`)
  const text = page.locator('textarea[aria-label=Text]')
  await expect(text).toHaveValue(table)
  await page.waitForTimeout(1500)
  expect(saves).toEqual([])
  await text.fill(table.replace('5', '6'))
  await expect.poll(() => read(second)).toBe(table.replace('5', '6'))
  await context.close()
})

test('two people never write over each other', async ({ browser, baseURL }) => {
  const mine = await browser.newContext({ storageState: authFile('member') })
  const theirs = await browser.newContext({ storageState: authFile('admin') })
  const page = await mine.newPage()
  await visit(page, `/articles/${id}`)
  await expect(editor(page)).toBeVisible()
  // The teammate's save reaches this page only as an answer to its own.
  const before = await (await call(theirs.request, baseURL!, 'GET', `/api/articles/${id}`)).json()
  await page.route(`**/api/articles/${id}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const change = { title: before.title, body: 'Theirs.', revision: before.revision }
      await call(theirs.request, baseURL!, 'PATCH', `/api/articles/${id}`, change)
    }
    await route.continue()
  })
  await editor(page).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' Mine.')
  await expect(page.getByText('changed this article while you were writing')).toBeVisible()
  await page.unroute(`**/api/articles/${id}`)
  await page.getByRole('button', { name: 'Keep mine as a separate article' }).click()
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(`${title} (my version)`)
  await expect(editor(page)).toContainText('Mine.')
  const after = await (await call(theirs.request, baseURL!, 'GET', `/api/articles/${id}`)).json()
  expect(after.body).toBe('Theirs.')
  await mine.close()
  await theirs.close()
})

test('articles move inside each other, and go together', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ storageState: authFile('member') })
  const child = await (
    await call(context.request, baseURL!, 'POST', '/api/articles', { title: `Inside ${stamp}` })
  ).json()
  const page = await context.newPage()
  await visit(page, `/articles/${child.id}`)
  await choose(page, 'Move…')
  await page.getByRole('dialog').getByRole('button', { name: 'Inside', exact: true }).click()
  await page.getByRole('option', { name: title, exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page.getByRole('navigation', { name: 'Inside' }).getByRole('link', { name: title })).toBeVisible()
  expect(
    (
      await call(context.request, baseURL!, 'POST', `/api/articles/${id}/move`, { parentId: child.id, index: 0 })
    ).status(),
  ).toBe(400)

  await visit(page, `/articles/${id}`)
  await choose(page, 'Delete…')
  await expect(page.getByText('the one inside it')).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.waitForURL(/\/articles$/)
  expect((await call(context.request, baseURL!, 'GET', `/api/articles/${child.id}`)).status()).toBe(404)
  expect((await page.goto(publicPath))?.status()).toBe(404)
  await context.close()
})
