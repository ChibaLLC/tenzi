import { expect, test } from '@playwright/test'
import { roleContexts } from '../helpers'

test('the team reads reports and asks about them; people outside it can’t', async ({ browser, baseURL }) => {
  const roles = await roleContexts(browser)
  const headers = { origin: baseURL! }
  // A visitor of its own: the customer of the other journeys may only open so many tickets.
  const visitor = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.172' } })
  try {
    const title = 'Reports journey: receipt is missing'
    const opened = await visitor.request.post('/api/tickets', {
      headers,
      multipart: { title, info: 'No receipt.' },
    })
    expect(opened.ok()).toBe(true)
    const { id } = await opened.json()
    const patch = (status: string) => roles.member.request.patch(`/api/tickets/${id}`, { headers, data: { status } })
    expect((await patch('Resolved')).ok()).toBe(true)

    // The same question through Tenzi's API and MCP, with a token that may only read reports.
    const issued = await roles.member.request.post('/api/account/tokens', {
      headers,
      data: { name: 'Reports', scopes: ['reports:read'] },
    })
    const token = (await issued.json()).token as string
    const auth = { authorization: `Bearer ${token}` }
    const query = '/api/v1/reports/query?measure=resolved&by=urgency&words=reports%20journey'
    const counted = await (await roles.external.request.get(query, { headers: auth })).json()
    expect(counted).toMatchObject({ total: 1, rows: [{ name: 'Normal', value: 1 }], examples: [{ id, title }] })
    expect((await roles.external.request.get('/api/v1/tickets', { headers: auth })).status()).toBe(403)
    expect(
      (
        await roles.external.request.get('/api/v1/reports/query?about=chats&measure=resolution', { headers: auth })
      ).status(),
    ).toBe(400)
    const tool = await roles.external.request.post('/mcp', {
      headers: { ...auth, accept: 'application/json, text/event-stream' },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'query_report', arguments: { measure: 'resolved', words: 'reports journey' } },
      },
    })
    expect(await tool.text()).toContain(title)

    // Closing it later doesn't move the day it was resolved.
    const before = (await (await roles.member.request.get(`/api/tickets/${id}`)).json()).resolvedAt
    expect((await patch('Closed')).ok()).toBe(true)
    expect((await (await roles.member.request.get(`/api/tickets/${id}`)).json()).resolvedAt).toBe(before)

    for (const path of ['/api/reports', '/api/reports/query?measure=opened'])
      expect((await roles.external.request.get(path)).status()).toBe(404)
    expect(
      (await roles.external.request.post('/api/reports/ask', { headers, data: { question: 'How many?' } })).status(),
    ).toBe(404)
    expect(
      (await roles.member.request.post('/api/reports/ask', { headers, data: { question: 'How many?' } })).status(),
    ).toBe(403) // AI is off

    const page = await roles.viewer.newPage()
    await page.route('**/api/ai/status', (r) =>
      r.fulfill({ json: { summaries: false, writing: false, triage: false, insights: true } }),
    )
    await page.goto('/', { waitUntil: 'networkidle' })
    await page.getByRole('link', { name: 'Reports', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: /resolved$/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Opened and resolved' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Period' }).click()
    await page.getByRole('option', { name: 'Last 7 days' }).click()
    await expect(page).toHaveURL(/days=7/)
    await expect(page.getByText('All 7 days')).toBeVisible()

    let asks = 0
    await page.route('**/api/reports/ask', (r) => {
      asks++
      if (asks === 1)
        return r.fulfill({ status: 502, json: { message: 'The AI provider didn’t answer. Try again in a moment.' } })
      return r.fulfill({
        json: {
          text: 'One, **resolved** the same day.',
          blocks: [
            { view: 'bars', answer: counted },
            { view: 'tickets', answer: counted },
          ],
        },
      })
    })
    await page.getByRole('link', { name: 'Ask', exact: true }).click()
    await page.getByLabel('Your question').fill('How many receipts went missing?')
    await page.keyboard.press('Enter')
    await expect(page.getByText('The AI provider didn’t answer')).toBeVisible()
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('One, resolved the same day.')).toBeVisible()
    await page.getByText('Look at some of them').click()
    await expect(page.getByRole('link', { name: title })).toHaveCount(2)
    await page.getByRole('link', { name: title }).first().click()
    await expect(page).toHaveURL(new RegExp(`/tickets/${id}`))
    // Still there on the way back, and gone when asked.
    await page.goBack()
    await expect(page.getByText('One, resolved the same day.')).toBeVisible()
    await page.getByRole('button', { name: 'New chat' }).click()
    await expect(page.getByRole('heading', { name: 'What would you like to know?' })).toBeVisible()
  } finally {
    await Promise.all([visitor, ...Object.values(roles)].map((c) => c.close()))
  }
})
