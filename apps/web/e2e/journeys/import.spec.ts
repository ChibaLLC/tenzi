import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { call, roleContexts, type Role } from '../helpers'

/**
 * The importer (rfcs/0010-importer.md): an admin looks at files before importing them, imports them twice without
 * making anything twice, and nobody hears about it.
 */
test.describe.configure({ mode: 'serial' })

const stamp = Date.now().toString(36)
const mail = (name: string) => `${name}-${stamp}@example.com`
let roles: Record<Role, BrowserContext>
let origin = ''
let page: Page

const csv = (name: string, lines: string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) })
const files = () => [
  csv('people.csv', [
    'id,name,email,role',
    `1,Jane Import,${mail('jane')},customer`,
    `2,Old Agent,${mail('agent')},agent`,
  ]),
  csv('tickets.csv', [
    'id,title,description,status,urgency,requester,assignee,labels,created_at',
    `1,Old printer ${stamp},It smokes,closed,urgent,1,2,Imported ${stamp},2024-01-02T10:00:00Z`,
    `2,Old scanner ${stamp},Too slow,open,,${mail('new')},,,2024-01-03T10:00:00Z`,
    `3,No date ${stamp},,,,,,,yesterday`,
  ]),
  csv('comments.csv', [
    'id,ticket,author,internal,body,created_at',
    '1,1,2,yes,Imported secret,2024-01-02T11:00:00Z',
    '2,1,2,no,Turn it off,2024-01-02T12:00:00Z',
  ]),
  csv('attachments.csv', ['file,ticket', 'smoke.txt,1']),
  { name: 'smoke.txt', mimeType: 'text/plain', buffer: Buffer.from('Smoke') },
]
const get = async (role: Role, path: string) => (await call(roles[role].request, origin, 'GET', path)).json()
const found = async () =>
  (await get('admin', `/api/tickets?q=${stamp}`)).items as {
    id: number
    title: string
    status: string
    createdAt: string
  }[]

test.beforeAll(async ({ browser, baseURL }) => {
  origin = new URL(baseURL!).origin
  roles = await roleContexts(browser)
  page = await roles.admin.newPage()
})
test.afterAll(async () => {
  for (const context of Object.values(roles)) await context.close()
})

async function choose() {
  await page.goto('/settings/import')
  await expect(async () => {
    await page.locator('input[type=file]').setInputFiles(files())
    await expect(page.getByRole('heading', { name: 'From CSV' })).toBeVisible({ timeout: 2000 })
  }).toPass()
}

test('the files are shown before anything is imported', async () => {
  await choose()
  await expect(page.locator('[data-import=tickets]')).toContainText('2')
  await expect(page.locator('[data-import=people]')).toContainText('3')
  await expect(page.getByText(`Old printer ${stamp}`)).toBeVisible()
  await expect(page.getByText('tickets.csv, line 4: write the date as 2026-01-31T09:30:00Z')).toBeVisible()
  expect(await found()).toEqual([])
})

test('importing makes tickets with their history, and tells nobody', async () => {
  const before = await get('member', '/api/notifications')
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByText('Imported 2 new tickets and 3 new people.')).toBeVisible()

  const tickets = await found()
  expect(tickets.map((t) => [t.title, t.status]).sort()).toEqual([
    [`Old printer ${stamp}`, 'Closed'],
    [`Old scanner ${stamp}`, 'Open'],
  ])
  const printer = tickets.find((t) => t.title.startsWith('Old printer'))!
  expect(printer.createdAt).toBe('2024-01-02T10:00:00.000Z')
  const detail = await get('admin', `/api/tickets/${printer.id}`)
  expect(detail).toMatchObject({
    creatorName: 'Jane Import',
    urgency: 'Urgent',
    visibility: 'private',
    assigneeId: null,
  })
  expect(detail.attachments.map((a: { name: string }) => a.name)).toEqual(['smoke.txt'])
  expect(detail.comments.map((c: { body: string; internal: boolean }) => [c.body, c.internal])).toEqual([
    ['Imported secret', true],
    ['Turn it off', false],
  ])
  expect(JSON.stringify(detail)).not.toContain('importKey')
  expect(await get('member', '/api/notifications')).toEqual(before)
  // Someone else's import isn't the customers' business.
  expect((await call(roles.external.request, origin, 'GET', `/api/tickets/${printer.id}`)).ok()).toBe(false)
})

test('importing again adds nothing', async () => {
  await choose()
  await expect(
    page.getByText('Already here: 3 people, 2 tickets, 2 comments, 1 attachment. They’re skipped.'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByText('Imported 0 new tickets and 0 new people.')).toBeVisible()
  expect(await found()).toHaveLength(2)
  const [printer] = (await found()).filter((t) => t.title.startsWith('Old printer'))
  const detail = await get('admin', `/api/tickets/${printer!.id}`)
  expect(detail.comments).toHaveLength(2)
  expect(detail.attachments).toHaveLength(1)
})

test('only admins can import, and what is sent is checked', async () => {
  const post = (role: Role, path: string, data: unknown) =>
    roles[role].request.post(`/api/settings/import/${path}`, { headers: { origin }, data })
  const person = { key: '1', name: 'X', email: null, team: false, company: null, createdAt: null }
  for (const role of ['member', 'external'] as const) {
    expect((await post(role, 'people', { source: 'CSV', people: [person] })).status()).toBe(403)
  }
  expect((await post('admin', 'people', { source: 'a:b', people: [person] })).status()).toBe(400)
  expect((await post('admin', 'people', { source: 'CSV', people: [{ ...person, email: 'x' }] })).status()).toBe(400)
  expect(
    (await post('admin', 'people', { source: 'CSV', people: Array.from({ length: 21 }, () => person) })).status(),
  ).toBe(400)
})

test('a file that can’t be read says why', async () => {
  await page.goto('/settings/import')
  await expect(async () => {
    await page
      .locator('input[type=file]')
      .setInputFiles([csv('tickets.csv', ['id,created_at', '1,2024-01-02T10:00:00Z'])])
    await expect(page.getByText('tickets.csv has no column title')).toBeVisible({ timeout: 2000 })
  }).toPass()
  // It stays until other files are chosen.
  await page.waitForTimeout(500)
  await expect(page.getByText('tickets.csv has no column title')).toBeVisible()
})

test('another file under the same name is refused, not mixed in', async () => {
  const post = (path: string, data: unknown) =>
    roles.admin.request.post(`/api/settings/import/${path}`, { headers: { origin }, data })
  const ticket = {
    key: '1',
    title: 'Other',
    body: '',
    status: 'Open',
    urgency: 'Default',
    requester: null,
    assignee: null,
    labels: [],
  }
  // Ticket 1 of the first file was made on 2024-01-02.
  const refused = await post('tickets', {
    source: 'CSV',
    tickets: [{ ...ticket, createdAt: Date.UTC(2025, 0, 1), updatedAt: null }],
  })
  expect(refused.status()).toBe(400)
  expect((await refused.json()).message).toContain('Give this import another name')
})

test('an import sent without the page is still in the audit log', async () => {
  const source = `API ${stamp}`
  const response = await roles.admin.request.post('/api/settings/import/people', {
    headers: { origin },
    data: {
      source,
      people: [{ key: '1', name: 'Api Person', email: mail('api'), team: false, company: null, createdAt: null }],
    },
  })
  expect(response.ok()).toBe(true)
  const log = await get('admin', '/api/settings/audit?action=workspace.import_started')
  expect(log.items.map((e: { target: { id: string } | null }) => e.target?.id)).toContain(source)
})
