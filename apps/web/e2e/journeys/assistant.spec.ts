import { expect, test } from '@playwright/test'
import { pretendAi, roleContexts } from '../helpers'

test('the assistant shows what it found, and only a person’s click sends what it wrote', async ({
  browser,
  baseURL,
}) => {
  const roles = await roleContexts(browser)
  const headers = { origin: baseURL! }
  // A visitor of its own: the customer of the other journeys may only open so many tickets.
  const visitor = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.173' } })
  try {
    const title = 'Assistant journey: lamp flickers'
    const opened = await visitor.request.post('/api/tickets', { headers, multipart: { title, info: 'Every evening.' } })
    expect(opened.ok()).toBe(true)
    const { id } = await opened.json()
    const comments = async () => (await (await visitor.request.get(`/api/tickets/${id}`)).json()).comments
    const before = (await comments()).length

    const data = { question: 'Show me open tickets' }
    for (const [outside, status] of [
      [visitor, 401],
      [roles.external, 404],
    ] as const)
      expect((await outside.request.post('/api/assistant', { headers, data })).status()).toBe(status)
    expect((await roles.member.request.post('/api/assistant', { headers, data })).status()).toBe(403) // AI is off

    const page = await roles.member.newPage()
    await page.goto('/', { waitUntil: 'networkidle' })
    const tab = page.getByRole('link', { name: 'AI', exact: true })
    await expect(tab).toHaveCount(0)
    await pretendAi(page, { assistant: true })
    await tab.click()

    const item = { title, to: `/tickets/${id}`, detail: 'Open' }
    const reply = { type: 'reply', text: '', blocks: [], sources: [], action: null, memory: '' }
    const answers: object[][] = [
      [{ type: 'problem', message: 'The AI provider didn’t answer. Try again in a moment.' }],
      [
        { type: 'step', text: 'Looking through tickets' },
        {
          ...reply,
          text: '1 ticket matches.',
          blocks: [{ view: 'found', of: 'tickets', total: 1, items: [item] }],
          memory: 'Saw the lamp',
        },
      ],
      [
        {
          ...reply,
          text: 'Here’s a reply. Read it before you send it.',
          sources: [item],
          action: { kind: 'reply', on: 'ticket', id, title, to: 'Visitor', text: 'A bulb is coming.' },
        },
      ],
    ]
    const asked: { question: string; history: { memory: string }[] }[] = []
    await page.route('**/api/assistant', (r) => {
      asked.push(r.request().postDataJSON())
      const lines = answers[asked.length - 1]!.map((line) => `${JSON.stringify(line)}\n`)
      return r.fulfill({ contentType: 'application/x-ndjson', body: lines.join('') })
    })
    const question = page.getByLabel('Your question')
    await question.fill('Which tickets are about lamps?')
    await question.press('Enter')
    await expect(page.getByText('The AI provider didn’t answer')).toBeVisible()
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('1 ticket matches.')).toBeVisible()
    await expect(page.getByRole('link', { name: title })).toHaveAttribute('href', `/tickets/${id}`)

    await question.fill('Tell them a bulb is coming')
    await question.press('Enter')
    const card = page.getByRole('form', { name: 'Reply to Visitor' })
    await expect(card).toBeInViewport({ ratio: 1 })
    expect(asked.at(-1)!.history.map((h) => h.memory)).toEqual(['Saw the lamp'])
    // Prepared, not sent.
    expect(await comments()).toHaveLength(before)
    await card.getByLabel('Reply').fill('A new bulb is on its way.')
    await card.getByRole('button', { name: 'Send reply' }).click()
    await expect(card.getByText('Reply sent')).toBeVisible()
    const after = await comments()
    expect(after).toHaveLength(before + 1)
    expect(JSON.stringify(after)).toContain('A new bulb is on its way.')

    // Still there on the way back, and gone when asked.
    await card.getByRole('link', { name: 'Open' }).click()
    await expect(page).toHaveURL(new RegExp(`/tickets/${id}`))
    await page.goBack()
    await expect(page.getByText('Reply sent')).toBeVisible()
    await page.getByRole('button', { name: 'New chat' }).click()
    await expect(page.getByRole('heading', { name: /^What do you need/ })).toBeVisible()
  } finally {
    await Promise.all([visitor, ...Object.values(roles)].map((c) => c.close()))
  }
})
