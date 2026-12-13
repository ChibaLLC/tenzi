import { test, expect } from '@playwright/test'
import { roleContexts } from '../helpers'

test('ticket AI keeps summaries near the title and edits private until explicitly used', async ({
  browser,
  baseURL,
}) => {
  const roles = await roleContexts(browser)
  try {
    const response = await roles.external.request.post('/api/tickets', {
      headers: { origin: baseURL!, 'x-forwarded-for': '203.0.113.153' },
      multipart: { title: 'Invoice columns missing', info: 'Export is missing the currency.' },
    })
    expect(response.ok()).toBe(true)
    const { id } = await response.json()
    const page = await roles.member.newPage()
    let summaryCalls = 0
    let posts = 0
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().endsWith(`/tickets/${id}/comments`)) posts++
    })
    await page.route('**/api/ai/status', (r) => r.fulfill({ json: { summaries: true, writing: true, triage: true } }))
    await page.route(`**/api/ai/tickets/${id}/summary`, (r) => {
      if (r.request().method() === 'GET') return r.fulfill({ body: 'null', contentType: 'application/json' })
      summaryCalls++
      return r.fulfill({
        json: { body: `Check the **export** (${summaryCalls}).`, createdAt: new Date().toISOString() },
      })
    })
    await page.route(`**/api/ai/tickets/${id}/suggestions`, (r) =>
      r.fulfill({ json: [{ id: 301, field: 'urgency', value: 'Urgent', state: 'pending', confidence: 0.8 }] }),
    )
    await page.route('**/api/ai/suggestions/301', (r) => r.fulfill({ json: [] }))
    const modes: string[] = []
    await page.route('**/api/ai/write', (r) => {
      modes.push(r.request().postDataJSON().mode)
      return r.fulfill({
        json: { text: r.request().postDataJSON().internal ? 'Private draft' : 'What format did you choose?' },
      })
    })
    await page.goto('/tickets?view=all', { waitUntil: 'networkidle' })
    await page.getByRole('link', { name: 'Invoice columns missing', exact: true }).click()
    const tools = page.getByRole('region', { name: 'AI tools' })
    await tools.getByRole('button', { name: 'Summarise' }).click()
    await expect(tools).toContainText('Check the export (1).')
    await tools.getByText('Hide summary').click()
    await tools.getByText('Show summary').click()
    expect(summaryCalls).toBe(1)
    await tools.getByText('Update summary').click()
    await expect(tools).toContainText('Check the export (2).')
    await expect(tools).toContainText('Urgency: Urgent')
    await tools.getByText('Dismiss').click()
    await expect(tools).not.toContainText('Urgency: Urgent')
    const box = page.getByPlaceholder('Write a comment… use @ to mention someone')
    await box.fill('My original reply')
    await tools.getByText('Draft a reply').click()
    await expect(page.getByText('Reply preview · Not sent')).toBeVisible()
    await expect(box).toHaveValue('My original reply')
    await page.getByText('Replace text', { exact: true }).click()
    await expect(box).toHaveValue('What format did you choose?')
    await page.getByText('Undo AI edit').click()
    await expect(box).toHaveValue('My original reply')
    await page.getByText('Ask for missing details').click()
    await page.getByText('Dismiss', { exact: true }).click()
    await expect(box).toHaveValue('My original reply')
    await page.getByRole('tab', { name: 'Internal note' }).click()
    await expect(tools.getByText('Draft a note')).toBeVisible()
    await page.getByText('Draft handoff').click()
    await page.getByText('Use draft', { exact: true }).click()
    await expect(page.getByPlaceholder(/Write an internal note/)).toHaveValue('Private draft')
    await page.getByRole('tab', { name: 'Reply' }).click()
    await expect(box).toHaveValue('My original reply')
    expect(modes).toEqual(['draft', 'clarify', 'handoff'])
    const refused = await roles.member.request.post('/api/ai/write', {
      headers: { origin: baseURL! },
      data: { ticketId: id, mode: 'handoff', internal: false },
    })
    expect(refused.status()).toBe(400)
    expect(posts).toBe(0)
    const customer = await roles.external.newPage()
    await customer.goto(`/tickets/${id}`)
    await expect(customer.getByRole('heading', { name: 'Invoice columns missing' })).toBeVisible()
    await expect(customer.getByRole('region', { name: 'AI tools' })).toHaveCount(0)
    expect((await roles.external.request.get(`/api/ai/tickets/${id}/summary`)).status()).toBe(404)
  } finally {
    await Promise.all(Object.values(roles).map((context) => context.close()))
  }
})
