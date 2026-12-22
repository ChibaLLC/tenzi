import { type ChildProcess, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { NATIVE_APP } from '../../shared/utils/native-app'
import { ADMIN, authFile, call, PEOPLE } from '../helpers'

/** Writing an article together (rfcs/0011-article-coediting.md), in two browsers. */
const stamp = Date.now().toString(36)
const editor = (page: Page) => page.getByRole('textbox', { name: 'Text' })
const paragraph = (page: Page, text: string) => editor(page).locator('p', { hasText: text })
const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible()

async function make(context: BrowserContext, baseURL: string, title: string, body: string) {
  const made = await call(context.request, baseURL, 'POST', '/api/articles', { title: `${title} ${stamp}`, body })
  expect(made.ok()).toBe(true)
  return (await made.json()).id as number
}
async function read(context: BrowserContext, baseURL: string, id: number) {
  return (await (await call(context.request, baseURL, 'GET', `/api/articles/${id}`)).json()) as {
    title: string
    body: string
    revision: number
  }
}
async function open(context: BrowserContext, id: number) {
  const page = await context.newPage()
  await page.goto(`/articles/${id}`)
  await expect(editor(page)).toBeVisible()
  await saved(page)
  return page
}
/** Writes at the end of the paragraph with this text. */
async function write(page: Page, after: string, text: string, delay = 0) {
  await paragraph(page, after).click()
  await page.keyboard.press('End')
  await page.keyboard.type(text, { delay })
}
/** Opens the editor's connection from any page, and answers how it ends: `open` when it doesn't. */
const connect = (page: Page, id: number) =>
  page.evaluate(
    (article) =>
      new Promise<string>((resolve) => {
        const url = new URL(`/_realtime/article?id=${article}&v=1`, location.href)
        url.protocol = 'ws:'
        const socket = new WebSocket(url)
        socket.addEventListener('message', () => resolve('open'))
        socket.addEventListener('close', () => resolve('refused'))
      }),
    id,
  )

test('two people write at once, see each other, and undo only their own', async ({ browser, baseURL }) => {
  const jane = await browser.newContext({ storageState: authFile('member') })
  const sam = await browser.newContext({ storageState: authFile('admin') })
  const id = await make(jane, baseURL!, 'Together', 'First\n\nMiddle\n\nLast')
  const [a, b] = await Promise.all([open(jane, id), open(sam, id)])
  await expect(paragraph(a, 'First')).toHaveCount(1)

  await Promise.all([write(a, 'First', ' from Jane', 25), write(b, 'Last', ' from Sam', 25)])
  for (const page of [a, b]) {
    await expect(paragraph(page, 'First from Jane')).toBeVisible()
    await expect(paragraph(page, 'Last from Sam')).toBeVisible()
  }
  // By name, beside the text and at the top.
  await expect(b.locator('.article-cursor')).toHaveText(/e2e_member/)
  await expect(b.getByRole('img', { name: 'Also here: e2e_member' })).toBeVisible()
  const results = await new AxeBuilder({ page: b }).include('main').analyze()
  expect(results.violations.map((violation) => violation.id)).toEqual([])

  await a.keyboard.press('Control+z')
  await expect(paragraph(b, 'from Jane')).toHaveCount(0)
  await expect(paragraph(a, 'Last from Sam')).toBeVisible()
  await a.keyboard.press('Control+y')
  await expect(paragraph(b, 'First from Jane')).toBeVisible()

  // The title too, without losing one's place.
  const titles = [a, b].map((page) => page.getByRole('textbox', { name: 'Title' }))
  await titles[0]!.press('Home')
  await titles[0]!.pressSequentially('A ')
  await titles[1]!.press('End')
  await titles[1]!.pressSequentially(' Z')
  for (const field of titles) await expect(field).toHaveValue(`A Together ${stamp} Z`)
  await titles[0]!.pressSequentially('B ')
  await expect(titles[1]!).toHaveValue(`A B Together ${stamp} Z`)
  await Promise.all([saved(a), saved(b)])

  await expect.poll(async () => (await read(jane, baseURL!, id)).title).toBe(`A B Together ${stamp} Z`)
  expect((await read(jane, baseURL!, id)).body.trim()).toBe('First from Jane\n\nMiddle\n\nLast from Sam')

  // Publishing takes the latest text, also what the other one just wrote.
  await write(b, 'Middle', ' just now')
  await expect(paragraph(a, 'Middle just now')).toBeVisible()
  await saved(b)
  await a.getByRole('button', { name: 'Publish', exact: true }).click()
  await a.getByRole('dialog').getByRole('button', { name: 'Publish' }).click()
  await expect(a.getByText('Published', { exact: true })).toBeVisible()
  const { publicPath } = (await read(jane, baseURL!, id)) as unknown as { publicPath: string }
  expect(await (await jane.request.get(publicPath)).text()).toContain('Middle just now')

  await b.close()
  await expect(a.getByRole('img', { name: /Also here/ })).toHaveCount(0)
  await jane.close()
  await sam.close()
})

test('one goes offline, keeps writing, and comes back', async ({ browser, baseURL }) => {
  const jane = await browser.newContext({ storageState: authFile('member') })
  const sam = await browser.newContext({ storageState: authFile('admin') })
  const id = await make(jane, baseURL!, 'Offline', 'First\n\nLast')
  const [a, b] = await Promise.all([open(jane, id), open(sam, id)])
  await jane.setOffline(true)
  await expect(a.getByText('Offline', { exact: true })).toBeVisible()
  await write(a, 'First', ' on a train')
  await expect(a.getByText('Offline, not saved yet')).toBeVisible()
  await write(b, 'Last', ' at a desk')
  await saved(b)
  await jane.setOffline(false)
  for (const page of [a, b]) {
    await expect(paragraph(page, 'First on a train')).toHaveCount(1)
    await expect(paragraph(page, 'Last at a desk')).toHaveCount(1)
    await saved(page)
  }
  expect((await read(sam, baseURL!, id)).body.trim()).toBe('First on a train\n\nLast at a desk')
  await jane.close()
  await sam.close()
})

test('a teammate’s list follows a new title without loading again', async ({ browser, baseURL }) => {
  const jane = await browser.newContext({ storageState: authFile('member') })
  const sam = await browser.newContext({ storageState: authFile('admin') })
  const id = await make(jane, baseURL!, 'Before', 'Text')
  const list = await sam.newPage()
  await list.goto('/articles')
  await expect(list.getByRole('link', { name: `Before ${stamp}` })).toBeVisible()
  const page = await open(jane, id)
  const loads: string[] = []
  list.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/articles') loads.push(request.url())
  })
  await page.getByRole('textbox', { name: 'Title' }).fill(`After ${stamp}`)
  await expect(list.getByRole('link', { name: `After ${stamp}` })).toBeVisible()
  await expect(list.getByRole('link', { name: `Before ${stamp}` })).toHaveCount(0)
  expect(loads).toEqual([])
  await jane.close()
  await sam.close()
})

test('two people change the same table and list while apart', async ({ browser, baseURL }) => {
  const jane = await browser.newContext({ storageState: authFile('member') })
  const sam = await browser.newContext({ storageState: authFile('admin') })
  const id = await make(jane, baseURL!, 'Table', '| A | B |\n| :- | -: |\n| 1 | 2 |\n\n- [ ] x\n- [ ] y')
  const [a, b] = await Promise.all([open(jane, id), open(sam, id)])
  const press = async (page: Page, name: string) => {
    await editor(page).getByRole('cell').first().click()
    await page.getByRole('group', { name: 'Table' }).getByRole('button', { name }).click()
  }
  await jane.setOffline(true)
  await press(a, 'Add a column')
  await editor(a).getByRole('checkbox', { name: 'x' }).click()
  await press(b, 'Add a row')
  await editor(b).getByRole('checkbox', { name: 'y' }).click()
  await saved(b)
  await jane.setOffline(false)
  for (const page of [a, b]) {
    await expect(editor(page).locator('tr')).toHaveCount(3)
    await expect(editor(page).locator('th')).toHaveCount(3)
    await expect(editor(page).locator('tr').last().locator('td')).toHaveCount(3)
    await expect(editor(page).locator('tr').nth(1).locator('td').first()).toHaveText(/^1/)
    for (const task of ['x', 'y']) await expect(editor(page).getByRole('checkbox', { name: task })).toBeChecked()
    await saved(page)
  }
  await jane.close()
  await sam.close()
})

test('a change through the API, and a text the editor can’t show, reach those who write', async ({
  browser,
  baseURL,
}) => {
  const jane = await browser.newContext({ storageState: authFile('member') })
  const sam = await browser.newContext({ storageState: authFile('admin') })
  const id = await make(jane, baseURL!, 'API', 'First\n\nLast')
  const page = await open(jane, id)
  await write(page, 'Last', ' live')
  await saved(page)
  const now = await read(sam, baseURL!, id)
  const patch = { title: now.title, body: now.body.replace('First', 'First by API'), revision: now.revision }
  expect((await call(sam.request, baseURL!, 'PATCH', `/api/articles/${id}`, patch)).ok()).toBe(true)
  await expect(paragraph(page, 'First by API')).toBeVisible()
  await expect(paragraph(page, 'Last live')).toBeVisible()

  // Plain Markdown is written together too.
  const html = await make(jane, baseURL!, 'HTML', 'Press <kbd>Ctrl</kbd>')
  const pages = []
  for (const context of [jane, sam]) {
    const plain = await context.newPage()
    await plain.goto(`/articles/${html}`)
    pages.push(plain)
  }
  const fields = pages.map((plain) => plain.locator('textarea[aria-label=Text]'))
  await fields[0]!.press('Control+Home')
  await fields[0]!.pressSequentially('A ')
  await fields[1]!.press('Control+End')
  await fields[1]!.pressSequentially(' Z')
  for (const field of fields) await expect(field).toHaveValue('A Press <kbd>Ctrl</kbd> Z')
  await fields[1]!.press('Control+z')
  await expect(fields[0]!).toHaveValue('A Press <kbd>Ctrl</kbd>')
  await jane.close()
  await sam.close()
})

test('only people who can write articles get in, and only as long as they can', async ({ browser, baseURL }) => {
  const admin = await browser.newContext({ storageState: authFile('admin') })
  const id = await make(admin, baseURL!, 'Access', 'Text')
  for (const role of ['viewer', 'external'] as const) {
    const context = await browser.newContext({ storageState: authFile(role) })
    const page = await context.newPage()
    await page.goto(role === 'viewer' ? `/articles/${id}` : '/')
    if (role === 'viewer') await expect(page.getByText('Text', { exact: true })).toBeVisible()
    await expect(editor(page)).toHaveCount(0)
    expect(await connect(page, id), role).toBe('refused')
    await context.close()
  }
  const visitor = await browser.newContext()
  const page = await visitor.newPage()
  await page.goto('/')
  expect(await connect(page, id)).toBe('refused')
  await visitor.close()

  // A member who becomes a viewer while writing.
  const context = await browser.newContext()
  expect((await call(admin.request, baseURL!, 'PATCH', '/api/settings', { signup: 'member' })).ok()).toBe(true)
  const account = { email: `writer-${stamp}@example.com`, name: `writer_${stamp}`, password: PEOPLE.member.password }
  const registered = await call(context.request, baseURL!, 'POST', '/api/auth/register', account)
  expect(registered.ok(), await registered.text()).toBe(true)
  await call(admin.request, baseURL!, 'PATCH', '/api/settings', { signup: 'invite' })
  const me = (await (await call(context.request, baseURL!, 'GET', '/api/_auth/session')).json()).user as { id: string }
  const writer = await open(context, id)
  await write(writer, 'Text', ' allowed')
  await saved(writer)
  const changed = await call(admin.request, baseURL!, 'PATCH', `/api/users/${me.id}`, { role: 'viewer' })
  expect(changed.ok(), await changed.text()).toBe(true)
  await writer.waitForTimeout(5500)
  await write(writer, 'Text allowed', ' refused')
  await expect(writer.getByText('You can’t write in this article any more')).toBeVisible()
  expect((await read(admin, baseURL!, id)).body.trim()).toBe('Text allowed')
  await context.close()
  await admin.close()
})

test('the desktop and mobile apps get in with their sign-in, and an API token doesn’t', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ storageState: authFile('member') })
  const id = await make(context, baseURL!, 'Apps', 'Text')
  const verifier = randomBytes(32).toString('base64url')
  const app = { client_id: NATIVE_APP.clientId, redirect_uri: NATIVE_APP.redirectUris[0] }
  const authorized = await call(context.request, baseURL!, 'POST', '/api/oauth/authorize', {
    ...app,
    response_type: 'code',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    scope: NATIVE_APP.scope,
    approve: true,
  })
  const code = new URL((await authorized.json()).redirect).searchParams.get('code')
  const post = async (path: string, token: string | null, body: unknown = {}) => {
    const response = await fetch(`${baseURL}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: NATIVE_APP.origins[0]!,
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    })
    expect(response.ok, `${path} ${await response.clone().text()}`).toBe(true)
    return response.json()
  }
  /** Connects with a ticket, as the apps do, and answers how it ends. */
  const enter = async (token: string) => {
    const { ticket } = (await post('/api/realtime/ticket', token)) as { ticket: string }
    const socket = new WebSocket(`${baseURL!.replace('http', 'ws')}/_realtime/article?id=${id}&v=1&ticket=${ticket}`)
    return new Promise<string>((resolve) => {
      socket.addEventListener('message', () => (resolve('open'), socket.close()))
      socket.addEventListener('error', () => resolve('refused'))
      socket.addEventListener('close', () => resolve('refused'))
    })
  }
  const native = await post('/oauth/token', null, {
    ...app,
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
  })
  expect(await enter(native.access_token)).toBe('open')

  const personal = await call(context.request, baseURL!, 'POST', '/api/account/tokens', {
    name: 'Listens only',
    scopes: ['notifications:read'],
  })
  expect(personal.ok(), await personal.text()).toBe(true)
  expect(await enter((await personal.json()).token)).toBe('refused')
  await context.close()
})

test('nothing is lost when the server dies while two people write', async ({ browser }) => {
  test.setTimeout(120_000)
  const port = Number(process.env.E2E_PORT || 3150) + 20
  const baseURL = `http://127.0.0.1:${port}`
  const folder = mkdtempSync(join(tmpdir(), 'tenzi-restart-'))
  let server: ChildProcess
  const start = async () => {
    server = spawn('node', ['.output/server/index.mjs'], {
      stdio: 'ignore',
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        LIBSQL_URL: `file:${join(folder, 'data.db').replaceAll('\\', '/')}`,
        NUXT_APP_SECRET: 'e2e-only-secret-not-used-anywhere-else-0123456789',
      },
    })
    await expect
      .poll(
        () =>
          fetch(`${baseURL}/healthz`).then(
            (r) => r.ok,
            () => false,
          ),
        { timeout: 60_000 },
      )
      .toBe(true)
  }
  const kill = () => new Promise((done) => server.once('exit', done) && server.kill('SIGKILL'))
  await start()
  try {
    const jane = await browser.newContext({ baseURL })
    expect((await call(jane.request, baseURL, 'POST', '/api/auth/register', { ...ADMIN, name: 'e2eadmin' })).ok()).toBe(
      true,
    )
    expect((await call(jane.request, baseURL, 'PATCH', '/api/settings', { signup: 'member' })).ok()).toBe(true)
    const sam = await browser.newContext({ baseURL })
    expect((await call(sam.request, baseURL, 'POST', '/api/auth/register', PEOPLE.member)).ok()).toBe(true)
    const id = await make(jane, baseURL, 'Restart', 'First\n\nLast')
    const [a, b] = await Promise.all([open(jane, id), open(sam, id)])

    await write(a, 'First', ' before')
    await expect(paragraph(b, 'First before')).toBeVisible()
    // At once, so not everything was stored.
    await kill()
    await write(a, 'First', ' during')
    await write(b, 'Last', ' meanwhile')
    await expect(a.getByText('Offline, not saved yet')).toBeVisible()
    await start()
    for (const page of [a, b]) {
      await expect(paragraph(page, 'First before during')).toHaveCount(1, { timeout: 30_000 })
      await expect(paragraph(page, 'Last meanwhile')).toHaveCount(1)
      await saved(page)
    }
    expect((await read(jane, baseURL, id)).body.trim()).toBe('First before during\n\nLast meanwhile')

    // Everyone closes the page: it is still there after another restart.
    await paragraph(a, 'Last meanwhile').click()
    await a.keyboard.press('End')
    // At the very moment of writing, before the browser had time to send it by itself.
    a.on('dialog', (dialog) => dialog.accept())
    const closed = a.waitForEvent('close')
    await a.keyboard.insertText(' and closed')
    await a.close({ runBeforeUnload: true })
    await closed
    await b.close()
    await expect.poll(async () => (await read(jane, baseURL, id)).body.trim()).toMatch(/and closed$/)
    await kill()
    await start()
    const again = await open(jane, id)
    await expect(paragraph(again, 'Last meanwhile and closed')).toHaveCount(1)
    await jane.close()
    await sam.close()
  } finally {
    await kill()
    rmSync(folder, { recursive: true, force: true })
  }
})
