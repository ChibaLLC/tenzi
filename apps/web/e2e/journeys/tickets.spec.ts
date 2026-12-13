import { expect, test } from '@playwright/test'
import { journey, PEOPLE, roleContexts } from '../helpers'

test('staff explicitly select a requester; the requester sees the ticket without staff filing details', async ({
  browser,
  baseURL,
}) => {
  const roles = await roleContexts(browser)
  const guest = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.82' } })
  const other = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.83' } })
  const headers = { origin: baseURL! }
  try {
    const customer = (await (await roles.external.request.get('/api/account')).json()).user
    const member = (await (await roles.member.request.get('/api/account')).json()).user
    await guest.request.post('/api/conversations', { headers, multipart: { subject: 'Guest', body: 'Hello' } })
    await other.request.post('/api/conversations', { headers, multipart: { subject: 'Other guest', body: 'Hello' } })
    for (const context of [roles.viewer, roles.external, guest]) {
      const denied = await context.request.post('/api/tickets', {
        headers,
        multipart: { title: 'Denied requester', info: 'Denied', requesterId: customer.id },
      })
      expect(denied.status()).toBe(403)
      expect((await context.request.get('/api/tickets/requesters?q=customer')).status()).toBeGreaterThanOrEqual(400)
    }
    const memberRequest = roles.member.request
    const issued = await memberRequest.post('/api/account/tokens', {
      headers,
      data: { name: 'Requester boundary test', scopes: ['tickets:write'] },
    })
    expect(issued.ok()).toBe(true)
    const { token, info } = await issued.json()
    try {
      const denied = await fetch(`${baseURL}/api/v1/tickets`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Denied API requester', info: 'Denied', requesterId: customer.id }),
      })
      expect(denied.status).toBe(403)
    } finally {
      await memberRequest.delete(`/api/account/tokens/${info.id}`, { headers })
    }
    for (const value of [PEOPLE.external.email, member.id]) {
      expect(
        (
          await memberRequest.post('/api/tickets', {
            headers,
            multipart: { title: 'Invalid requester', info: 'Denied', requesterId: value },
          })
        ).status(),
      ).toBe(404)
    }
    const guestSession = (await (await guest.request.get('/api/_auth/session')).json()).user
    const guestTicket = await memberRequest.post('/api/tickets', {
      headers,
      multipart: { title: 'Filed for guest', info: 'Guest report', requesterId: guestSession.id, urgency: 'Urgent' },
    })
    expect(guestTicket.ok()).toBe(true)
    const { id: guestTicketId } = await guestTicket.json()
    expect((await guest.request.get(`/api/tickets/${guestTicketId}`)).ok()).toBe(true)
    expect((await other.request.get(`/api/tickets/${guestTicketId}`)).status()).toBe(404)
    const guestPage = await guest.newPage()
    const guestPath = `/tickets/${guestTicketId}`
    await guestPage.goto('/')
    await guestPage.getByRole('link', { name: /Filed for guest/ }).click()
    await expect(guestPage).toHaveURL(guestPath)
    await guestPage.reload()
    await expect(guestPage.getByRole('heading', { name: 'Filed for guest' })).toBeVisible()
    await guestPage.getByPlaceholder('Write a reply…').fill('More details from this browser')
    await guestPage.getByRole('button', { name: 'Reply', exact: true }).click()
    await expect(guestPage.getByText('More details from this browser', { exact: true })).toBeVisible()
    expect((await other.request.get(guestPath)).status()).toBe(404)
    expect(await (await other.request.get('/')).text()).not.toContain('Filed for guest')
    const decision = async (id: number) => {
      const response = await memberRequest.get(`/api/pages?subjectType=ticket&subjectId=${id}&state=all`)
      expect(response.ok()).toBe(true)
      return (await response.json())[0]?.decision
    }
    expect(await decision(guestTicketId)).toMatchObject({ declaredBy: 'team', outcome: 'paged' })
    for (const [session, source] of [
      [other, 'guest'],
      [roles.external, 'customer'],
    ] as const) {
      const direct = await session.request.post('/api/tickets', {
        headers,
        multipart: { title: `Direct ${source}`, info: 'Direct request', urgency: 'Urgent' },
      })
      expect(direct.ok()).toBe(true)
      expect(await decision((await direct.json()).id)).toMatchObject({ declaredBy: source })
    }
    const filed = await memberRequest.post('/api/tickets', {
      headers,
      multipart: {
        title: 'Urgent customer request',
        info: 'Staff request',
        requesterId: customer.id,
        urgency: 'Urgent',
      },
    })
    expect(filed.ok()).toBe(true)
    expect(await decision((await filed.json()).id)).toMatchObject({ declaredBy: 'team', outcome: 'paged' })
    const viewerPage = await roles.viewer.newPage()
    await viewerPage.goto('/')
    const findGuest = journey(viewerPage)
    await findGuest.click(
      viewerPage.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tickets', exact: true }),
    )
    await expect(viewerPage.locator('[data-ticket-list-ready]')).toBeVisible()
    const search = viewerPage.getByRole('textbox', { name: 'Search tickets' })
    await findGuest.click(search)
    await search.fill(guestSession.name)
    await expect.poll(() => new URL(viewerPage.url()).searchParams.get('q')).toBe(guestSession.name)
    await findGuest.click(viewerPage.getByRole('link', { name: 'Filed for guest', exact: true }))
    await expect(viewerPage.getByRole('heading', { name: 'Filed for guest', exact: true })).toBeVisible()
    expect(findGuest.clicks).toBe(3)

    const page = await roles.member.newPage()
    await page.goto('/tickets', { waitUntil: 'networkidle' })
    const j = journey(page)
    await j.click(page.getByRole('link', { name: 'New ticket', exact: true }))
    expect(j.clicks).toBe(1)
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: 'Requester' }).click()
    await page.getByPlaceholder('Search customers by name or email…').fill(PEOPLE.external.email)
    await page.getByRole('option', { name: new RegExp(PEOPLE.external.email) }).click()
    await page.getByRole('textbox', { name: 'Title' }).fill('Filed for customer')
    await page.getByRole('textbox', { name: 'Description' }).fill('A customer asked for help.')
    await page.getByRole('button', { name: 'Open ticket', exact: true }).click()
    await expect(page).toHaveURL(/\/tickets\/\d+$/)
    const path = new URL(page.url()).pathname
    const requesterRead = await roles.external.request.get(`/api${path}`)
    expect(requesterRead.ok()).toBe(true)
    const detail = await requesterRead.json()
    expect(detail.creatorId).toBe(customer.id)
    expect(detail.creatorName).toBe(customer.name)
    expect(JSON.stringify(detail)).not.toContain(member.id)
    expect((await other.request.get(`/api${path}`)).status()).toBe(404)
    const notice = (await (await roles.external.request.get('/api/notifications')).json()).find(
      (n: { link: string }) => n.link === path,
    )
    expect(notice.message).toContain('Support opened a ticket for you')
    expect(notice.message).not.toContain(member.name)
    const replied = await roles.external.request.post(`/api${path}/comments`, {
      headers,
      multipart: { body: 'Thank you, here are more details.' },
    })
    expect(replied.ok()).toBe(true)
    expect(await (await roles.external.request.get(`/api${path}`)).text()).toContain('here are more details')
    const audit = await roles.admin.request.get('/api/settings/audit?action=ticket.opened_for_requester')
    expect(await audit.text()).toContain(member.id)
  } finally {
    await Promise.all([...Object.values(roles), guest, other].map((context) => context.close()))
  }
})

test('Back restores the filtered table and selection; neighbors cross a page boundary', async ({
  browser,
  baseURL,
}) => {
  const roles = await roleContexts(browser)
  const headers = { origin: baseURL! }
  try {
    const request = roles.admin.request
    for (let i = 1; i <= 22; i++) {
      const created = await request.post('/api/tickets', {
        headers,
        multipart: { title: `Package4 scroll ${i}`, info: 'Filtered journey' },
      })
      expect(created.ok()).toBe(true)
      const { id } = await created.json()
      expect((await request.patch(`/api/tickets/${id}`, { headers, data: { status: 'Pending' } })).ok()).toBe(true)
    }
    const page = await roles.admin.newPage()
    await page.setViewportSize({ width: 1440, height: 700 })
    await page.goto('/tickets?status=Pending&assignee=none&q=Package4+scroll')
    await expect(page.locator('[data-ticket-list-ready]')).toBeVisible()
    await expect(page.getByLabel('Active filters')).toContainText('Pending')
    await expect(page.getByText('22 tickets', { exact: true })).toBeVisible()
    const row = page.getByRole('link', { name: 'Package4 scroll 3', exact: true })
    await row.scrollIntoViewIfNeeded()
    const scroller = page.locator('[data-slot="body"]').filter({ has: row }).last()
    const scroll = await scroller.evaluate((el) => el.scrollTop)
    expect(scroll).toBeGreaterThan(0)
    const j = journey(page)
    await j.click(row)
    await expect(page.getByRole('heading', { name: 'Package4 scroll 3', exact: true })).toBeVisible()
    await j.click(page.getByRole('link', { name: 'Back', exact: true }))
    expect(j.clicks).toBe(2)
    await expect(page).toHaveURL(/status=Pending.*assignee=none/)
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(scroll)
    await expect(row.locator('xpath=ancestor::*[@data-ticket-row]')).toHaveClass(/border-primary/)
    await row.click()
    await page.getByRole('link', { name: 'Next ticket' }).click()
    await expect(page.getByRole('heading', { name: 'Package4 scroll 2', exact: true })).toBeVisible()
    await expect(page).toHaveURL(/page=2/)
    await page.getByRole('link', { name: 'Previous ticket' }).click()
    await expect(page.getByRole('heading', { name: 'Package4 scroll 3', exact: true })).toBeVisible()
    await page.setViewportSize({ width: 320, height: 700 })
    for (const label of ['Back', 'Next ticket', 'Previous ticket']) {
      const target = page.getByRole('link', { name: label, exact: true })
      await expect(target).toBeInViewport()
      expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    }
  } finally {
    await Promise.all(Object.values(roles).map((context) => context.close()))
  }
})

test('the task origin filter and marker lead back to the source ticket', async ({ browser, baseURL }) => {
  const roles = await roleContexts(browser)
  const headers = { origin: baseURL! }
  try {
    const request = roles.admin.request
    const { id: assigneeId } = (await (await request.get('/api/account')).json()).user
    expect(
      (await request.post('/api/projects', { headers, data: { name: 'Ticket origin', key: 'ORIGIN' } })).ok(),
    ).toBe(true)
    const { id } = await (
      await request.post('/api/tickets', {
        headers,
        multipart: { title: 'Source ticket package four', info: 'Handoff' },
      })
    ).json()
    const { id: task } = await (
      await request.post(`/api/tickets/${id}/task`, { headers, data: { projectKey: 'ORIGIN' } })
    ).json()
    expect((await request.patch(`/api/tasks/${task}`, { headers, data: { assigneeId } })).ok()).toBe(true)
    expect(
      (
        await request.post('/api/projects/ORIGIN/tasks', {
          headers,
          data: { title: 'Ordinary project task', assigneeId },
        })
      ).ok(),
    ).toBe(true)
    const page = await roles.admin.newPage()
    await page.goto('/projects/ORIGIN?view=list', { waitUntil: 'networkidle' })
    await expect(page.getByRole('button', { name: /Ordinary project task/ })).toBeVisible()
    const filter = page.getByRole('button', { name: 'From a ticket', exact: true })
    await expect(async () => {
      if ((await filter.getAttribute('aria-pressed')) !== 'true') await filter.click()
      await expect(filter).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 })
    }).toPass()
    await expect(page.getByRole('button', { name: /Ordinary project task/ })).toHaveCount(0)
    await page.goto('/my-tasks?origin=ticket')
    await expect(page.getByRole('button', { name: /Ordinary project task/ })).toHaveCount(0)
    const j = journey(page)
    await j.click(page.getByRole('button', { name: /Source ticket package four.*From a ticket/ }))
    await j.click(page.getByRole('link', { name: /Source ticket package four/ }))
    await expect(page).toHaveURL(new RegExp(`/tickets/${id}$`))
    expect(j.clicks).toBe(2)
  } finally {
    await Promise.all(Object.values(roles).map((context) => context.close()))
  }
})
