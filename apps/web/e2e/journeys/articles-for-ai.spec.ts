import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { call, roleContexts } from '../helpers'

/**
 * The knowledge base for AI: assistants search, read and draft articles through the API and MCP but can't publish, and
 * Tenzi's own drafts use articles without ever putting unpublished text in the prompt of a customer's reply.
 */
test.describe.configure({ mode: 'serial' })

const stamp = Date.now().toString(36)
const word = `turnstile${stamp}`

/** An OpenAI-compatible provider that keeps the prompts it gets. */
const prompts: string[] = []
let provider: Server
test.beforeAll(async () => {
  provider = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => (body += part))
    request.on('end', () => {
      prompts.push(body)
      response.setHeader('content-type', 'application/json')
      response.end(
        JSON.stringify({
          id: 'x',
          object: 'chat.completion',
          created: 0,
          model: 'test',
          choices: [{ index: 0, message: { role: 'assistant', content: 'A draft' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      )
    })
  })
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve))
})
test.afterAll(() => {
  provider.close()
})

async function token(request: APIRequestContext, baseURL: string, scopes: string[]) {
  const response = await call(request, baseURL, 'POST', '/api/account/tokens', { name: `e2e ${stamp}`, scopes })
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { token: string }).token
}

test('a token reads and drafts articles within its scopes and role, and never publishes', async ({
  browser,
  playwright,
  baseURL,
}) => {
  const roles = await roleContexts(browser)
  const api = await playwright.request.newContext({ baseURL })
  const as = (secret: string) => ({
    get: (path: string) => api.get(`/api/v1${path}`, { headers: { authorization: `Bearer ${secret}` } }),
    send: (method: string, path: string, data?: unknown) =>
      api.fetch(`/api/v1${path}`, { method, data, headers: { authorization: `Bearer ${secret}` } }),
    mcp: async (method: string, params: unknown) => {
      const response = await api.post('/mcp', {
        headers: { authorization: `Bearer ${secret}`, accept: 'application/json, text/event-stream' },
        data: { jsonrpc: '2.0', id: 1, method, params },
      })
      const text = await response.text()
      return JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text).result
    },
  })
  try {
    const both = ['articles:read', 'articles:write']
    const member = as(await token(roles.member.request, baseURL!, both))
    const reader = as(await token(roles.member.request, baseURL!, ['articles:read']))
    const other = as(await token(roles.member.request, baseURL!, ['tickets:read']))
    const viewer = as(await token(roles.viewer.request, baseURL!, both))

    const draft = { title: `Open a ${word}`, body: 'Press the green button.' }
    expect((await viewer.send('POST', '/articles', draft)).status()).toBe(403)
    expect((await reader.send('POST', '/articles', draft)).status()).toBe(403)
    expect((await other.get('/articles')).status()).toBe(403)

    const created = await (await member.send('POST', '/articles', draft)).json()
    expect(created).toMatchObject({ title: draft.title, status: 'internal', publicUrl: null, revision: 1 })
    const path = `/articles/${created.id}`
    expect((await other.get(path)).status()).toBe(403)
    expect(await (await viewer.get(path)).json()).toMatchObject({ body: draft.body, publishedBody: null })
    expect((await viewer.send('PATCH', path, { ...draft, revision: 1 })).status()).toBe(403)

    // Nothing publishes, moves or deletes, and extra fields don't either.
    expect((await member.send('DELETE', path)).status()).toBe(405)
    expect((await member.send('POST', `${path}/publish`, { published: true, revision: 1 })).status()).toBe(404)
    expect((await member.send('POST', `${path}/move`, { parentId: null, index: 0 })).status()).toBe(404)
    const sneaky = await member.send('PATCH', path, { ...draft, body: 'Second', revision: 1, published: true })
    expect(await sneaky.json()).toMatchObject({ status: 'internal', revision: 2 })

    // Someone's newer text is never written over.
    const late = await member.send('PATCH', path, { ...draft, body: 'Late', revision: 1 })
    expect(late.status()).toBe(409)
    expect((await late.json()).data).toEqual({ code: 'article_changed' })
    expect((await (await member.get(path)).json()).body).toBe('Second')

    // Published by a person, then changed by the assistant: customers still read the first text.
    const publish = { published: true, revision: 2 }
    expect((await call(roles.member.request, baseURL!, 'POST', `/api${path}/publish`, publish)).ok()).toBe(true)
    await member.send('PATCH', path, { title: `Newer ${word}`, body: 'Unreleased text', revision: 2 })
    const publicUrl = `${new URL(baseURL!).origin}/help/open-a-${word}-${created.id}`
    expect(await (await reader.get(path)).json()).toMatchObject({
      status: 'published',
      hasUnpublishedChanges: true,
      publicUrl,
      body: 'Unreleased text',
      publishedBody: 'Second',
    })
    expect((await api.get(publicUrl)).ok()).toBe(true)
    expect((await (await reader.get('/articles?q=unreleased&status=published')).json()).total).toBe(0)

    // The same as MCP tools, with links to the address the assistant connected to.
    const names = async (who: ReturnType<typeof as>) =>
      ((await who.mcp('tools/list', {})).tools as { name: string }[]).map((tool) => tool.name)
    expect((await names(member)).filter((name) => name.includes('article'))).toEqual([
      'search_articles',
      'get_article',
      'create_article_draft',
      'update_article_draft',
    ])
    expect((await names(reader)).filter((name) => name.includes('article'))).toEqual(['search_articles', 'get_article'])
    const found = await member.mcp('tools/call', { name: 'search_articles', arguments: { q: word } })
    expect(found.structuredContent.data).toMatchObject([{ id: created.id, status: 'published', publicUrl }])
  } finally {
    await api.dispose()
    await Promise.all(Object.values(roles).map((context) => context.close()))
  }
})

test('what an assistant writes joins the text of a person who has the article open', async ({ browser, baseURL }) => {
  const roles = await roleContexts(browser)
  try {
    const { request } = roles.member
    const secret = await token(request, baseURL!, ['articles:write'])
    const article = { title: `Shared ${stamp}`, body: 'First paragraph.' }
    const { id, revision } = await (await call(request, baseURL!, 'POST', '/api/articles', article)).json()
    const page = await roles.admin.newPage()
    await page.goto(`/articles/${id}`)
    const editor = page.getByRole('textbox', { name: 'Text' })
    await expect(editor).toContainText('First paragraph.')
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    const body = 'First paragraph.\n\nFrom the assistant.'
    const response = await request.post('/mcp', {
      headers: { authorization: `Bearer ${secret}`, accept: 'application/json, text/event-stream' },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'update_article_draft', arguments: { ...article, id, body, revision } },
      },
    })
    expect(await response.text()).not.toContain('"isError":true')
    await expect(editor).toContainText('From the assistant.')
    await editor.getByText('First paragraph.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' And a person.')
    const text = async () => (await (await call(request, baseURL!, 'GET', `/api/articles/${id}`)).json()).body as string
    await expect.poll(text).toBe('First paragraph. And a person.\n\nFrom the assistant.')
  } finally {
    await Promise.all(Object.values(roles).map((context) => context.close()))
  }
})

test('a draft for a customer uses published articles only, and shows which', async ({ browser, baseURL }) => {
  const roles = await roleContexts(browser)
  try {
    const settings = {
      provider: 'openai',
      model: 'test',
      baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`,
      apiKey: 'test',
      classifier: 'llm',
      enabled: true,
      features: { writing: true, summaries: false, triage: false },
    }
    const saved = await call(roles.admin.request, baseURL!, 'PATCH', '/api/settings/ai', settings)
    expect(saved.ok(), await saved.text()).toBe(true)
    await call(roles.member.request, baseURL!, 'POST', '/api/articles', {
      title: `${word} runbook`,
      body: `Only for us: restart the ${word} controller.`,
    })
    const opened = await roles.external.request.post('/api/tickets', {
      headers: { origin: new URL(baseURL!).origin, 'x-forwarded-for': '203.0.113.171' },
      multipart: { title: `How do I open the ${word}?`, info: 'It is stuck.' },
    })
    expect(opened.ok(), await opened.text()).toBe(true)
    const ticketId = (await opened.json()).id as number

    const page = await roles.member.newPage()
    await page.goto(`/tickets/${ticketId}`, { waitUntil: 'networkidle' })
    await page.getByRole('region', { name: 'AI tools' }).getByText('Draft a reply').click()
    const used = page.getByRole('list', { name: 'Articles the AI read' })
    await expect(used.getByRole('listitem')).toHaveCount(1)
    await expect(used.getByRole('link', { name: `Open a ${word}` })).toHaveAttribute('href', /^\/help\/open-a-/)
    const reply = prompts.at(-1)!
    expect(reply).toContain('Second')
    for (const secret of ['Only for us', 'runbook', 'Unreleased text', 'Newer']) expect(reply).not.toContain(secret)

    await page.getByRole('tab', { name: 'Internal note' }).click()
    await expect(used).toHaveCount(0)
    await page.getByRole('region', { name: 'AI tools' }).getByText('Draft a note').click()
    await expect(used.getByRole('listitem')).toHaveCount(2)
    await expect(used).toContainText('Internal')
    expect(prompts.at(-1)).toContain('Only for us')
  } finally {
    await call(roles.admin.request, baseURL!, 'PATCH', '/api/settings/ai', { enabled: false, apiKey: null })
    await Promise.all(Object.values(roles).map((context) => context.close()))
  }
})
