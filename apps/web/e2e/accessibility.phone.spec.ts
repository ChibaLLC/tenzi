import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ADMIN, authFile, PEOPLE } from './helpers'

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Phone navigation' })
const toggle = (page: Page) => page.getByRole('switch', { name: 'Phone bottom tabs' })

async function ready(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded' })
  // The SSR controls appear before their event handlers, especially on a cold dev server.
  await page.waitForFunction(() => {
    const root = document.getElementById('__nuxt') as
      (HTMLElement & { __vue_app__?: { $nuxt?: { isHydrating: boolean } } }) | null
    return root?.__vue_app__?.$nuxt?.isHydrating === false
  })
}

async function enable(page: Page) {
  await ready(page, '/account#appearance')
  await expect(toggle(page)).not.toBeChecked()
  await toggle(page).press('Space')
  await expect(toggle(page)).toBeChecked()
}

for (const role of ['admin', 'member', 'viewer'] as const) {
  test.describe(role, () => {
    test.use({ storageState: authFile(role) })

    test('can opt in on this device and sees only authorized navigation', async ({ page }) => {
      await ready(page, '/')
      await expect(tabs(page)).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Open sidebar' })).toBeVisible()
      await enable(page)
      await ready(page, '/')
      await expect(tabs(page).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('button', { name: 'Open sidebar' })).toHaveCount(0)
      const more = tabs(page).getByRole('button', { name: 'More' })
      await more.press('Enter')
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('link', { name: 'Tickets', exact: true })).toBeVisible()
      await expect(drawer.getByRole('button', { name: 'Close sidebar' })).toBeFocused()
      await expect(drawer.getByRole('link', { name: 'Settings', exact: true })).toHaveCount(role === 'admin' ? 1 : 0)
      await page.keyboard.press('Escape')
      await expect(drawer).toHaveCount(0)
      await expect(more).toBeFocused()
      await tabs(page).getByRole('link', { name: 'Tickets' }).press('Enter')
      await expect(page.getByRole('heading', { name: 'Tickets', exact: true })).toBeFocused()
      await expect(tabs(page).getByRole('link', { name: 'Tickets' })).toHaveAttribute('aria-current', 'page')
      await page.getByRole('link', { name: 'New ticket', exact: true }).first().click()
      await expect(page).toHaveURL(/\/tickets\/new$/)
      await expect(tabs(page)).toHaveCount(0)
      await ready(page, '/account#appearance')
      await expect(toggle(page)).toBeChecked()
      await toggle(page).press('Space')
      await ready(page, '/tickets')
      await expect(tabs(page)).toHaveCount(0)
    })
  })
}

test.describe('trial layout and accessibility', () => {
  test.use({ storageState: authFile('admin') })

  test('the drawer keeps its controls inside the portrait and landscape safe areas', async ({ context, page }) => {
    await enable(page)
    await ready(page, '/')
    const cdp = await context.newCDPSession(page)
    try {
      for (const { width, height, insets } of [
        { width: 390, height: 844, insets: { top: 48, bottom: 34, left: 0, right: 0 } },
        { width: 844, height: 390, insets: { top: 0, bottom: 21, left: 47, right: 47 } },
      ]) {
        await page.setViewportSize({ width, height })
        await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
        const trigger = page.getByRole('button', { name: width === 390 ? 'More' : 'Open sidebar', exact: true })
        await trigger.click()
        const drawer = page.getByRole('dialog')
        const close = drawer.getByRole('button', { name: 'Close sidebar' })
        const account = drawer.getByRole('button', { name: /^Account menu/ })
        await expect(account).toBeVisible()
        await expect
          .poll(async () => {
            const button = (await close.boundingBox())!
            const footer = (await account.boundingBox())!
            const panel = (await drawer.boundingBox())!
            return {
              closeIsSafe: button.y >= insets.top && button.x >= insets.left,
              closeIsTappable: button.width >= 44 && button.height >= 44,
              accountIsSafe:
                footer.y + footer.height <= height - insets.bottom &&
                footer.x >= insets.left &&
                footer.x + footer.width <= Math.min(panel.x + panel.width - insets.right, width - insets.right),
            }
          })
          .toEqual({ closeIsSafe: true, closeIsTappable: true, accountIsSafe: true })
        await close.click()
        await expect(drawer).toHaveCount(0)
      }
    } finally {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} })
      await cdp.detach()
    }
  })

  for (const optIn of [true, false]) {
    test(`resizing to desktop releases the ${optIn ? 'More' : 'default sidebar'} drawer`, async ({ page }) => {
      if (optIn) await enable(page)
      await ready(page, '/')
      const trigger = page.getByRole('button', { name: optIn ? 'More' : 'Open sidebar', exact: true })
      await trigger.click()
      await expect(page.getByRole('dialog').getByRole('button', { name: 'Close sidebar' })).toBeFocused()

      await page.setViewportSize({ width: 1050, height: 844 })
      await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(0)
      await expect(page.locator('#__nuxt')).not.toHaveAttribute('aria-hidden', 'true')
      await expect(page.locator('body')).not.toHaveCSS('pointer-events', 'none')
      await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
      const tickets = page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Tickets' })
      await tickets.focus()
      await expect(tickets).toBeFocused()
      await tickets.click()
      await expect(page.getByRole('heading', { name: 'Tickets', exact: true })).toBeVisible()

      await page.setViewportSize({ width: 390, height: 844 })
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(0)
      await trigger.click()
      await page.getByRole('dialog').getByRole('button', { name: 'Close sidebar' }).click()
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    })
  }

  test('320 px, 390 px and tablet; search, keyboard, composer and separate scroll area', async ({ page, baseURL }) => {
    await enable(page)
    const headers = { origin: new URL(baseURL!).origin }
    for (let i = 1; i <= 9; i++) {
      const created = await page.request.post('/api/tickets', {
        headers,
        multipart: { title: `Phone scrolling ticket ${i}`, info: 'A ticket for the phone scroll test.' },
      })
      expect(created.ok()).toBe(true)
    }
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 })
      await ready(page, '/tickets')
      await expect(tabs(page)).toBeVisible()
      const rect = (await tabs(page).boundingBox())!
      const panel = (await page.locator('#dashboard-panel-tickets > [data-slot="body"]').boundingBox())!
      expect(panel.y + panel.height).toBeLessThanOrEqual(rect.y + 1)
      for (const control of await tabs(page).locator('a, button').all()) {
        const size = (await control.boundingBox())!
        expect(size.width).toBeGreaterThanOrEqual(44)
        expect(size.height).toBeGreaterThanOrEqual(44)
      }
      const last = page.getByRole('link', { name: /^Phone scrolling ticket / }).last()
      await last.focus()
      await expect(last).toBeInViewport()
      const row = (await last.boundingBox())!
      expect(row.y + row.height).toBeLessThanOrEqual(rect.y)
      await expect(page.getByRole('link', { name: 'New ticket', exact: true }).first()).toBeInViewport()
      await page.getByRole('button', { name: 'Search…', exact: true }).click()
      const search = page.getByRole('dialog', { name: 'Search…' })
      await expect(search).toBeVisible()
      await expect(tabs(page)).toBeHidden()
      await page.keyboard.press('Escape')
      await expect(tabs(page)).toBeVisible()
    }
    await ready(page, '/conversations')
    await page.getByRole('textbox', { name: 'Search chats' }).focus()
    await expect(tabs(page)).toBeHidden()
    await page.getByRole('textbox', { name: 'Search chats' }).blur()
    await expect(tabs(page)).toBeVisible()
    await page.getByRole('button', { name: /^Direct messages/ }).click()
    await expect(tabs(page)).toBeHidden()
    await ready(page, '/conversations?c=1')
    await expect(tabs(page)).toHaveCount(0)
    await page.setViewportSize({ width: 768, height: 1024 })
    await ready(page, '/projects')
    await expect(tabs(page)).toBeHidden()
    await expect(page.getByRole('button', { name: 'Open sidebar' })).toBeVisible()
    await page.setViewportSize({ width: 1440, height: 900 })
    await ready(page, '/projects')
    await expect(page.getByRole('button', { name: 'Search…', exact: false }).locator('kbd').last()).toBeVisible()
  })

  test('a failed task list has one retry, no empty state, and recovers', async ({ page }) => {
    await ready(page, '/')
    const request = '**/api/tasks/mine'
    await page.route(request, (route) => route.fulfill({ status: 503, json: {} }))
    // A client transition sends the data request through Playwright's browser interception.
    await page.getByRole('button', { name: 'Open sidebar' }).click()
    await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'My tasks' }).click()
    await expect(page.getByText('Could not load your tasks')).toBeVisible()
    await expect(page.getByText('Nothing assigned to you')).toHaveCount(0)
    const retry = page.getByRole('button', { name: 'Try again' })
    await expect(retry).toHaveCount(1)
    await page.unroute(request)
    await retry.click()
    await expect(page.getByText('Could not load your tasks')).toHaveCount(0)
  })

  test('connection trouble is announced with visible words', async ({ context, page }) => {
    await ready(page, '/')
    await context.setOffline(true)
    try {
      const notice = page.getByText('Offline. Check your connection.', { exact: true })
      await expect(notice).toBeVisible()
      await expect(notice.locator('..')).toHaveAttribute('role', 'status')
    } finally {
      await context.setOffline(false)
    }
    await expect(page.getByText('Offline. Check your connection.')).toHaveCount(0)
  })

  test('axe on main pages, including reduced motion and a nondefault accent in dark mode', async ({
    browser,
    page,
    baseURL,
  }) => {
    await enable(page)
    const branding = page.request
    const headers = { origin: new URL(baseURL!).origin }
    const guest = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
    try {
      const chat = await guest.request.post('/api/conversations', {
        headers: { ...headers, 'x-forwarded-for': '203.0.113.156' },
        multipart: { subject: 'Unread phone chat', body: 'Please help' },
      })
      expect(chat.ok(), `guest chat: ${chat.status()} ${await chat.text()}`).toBe(true)
    } finally {
      await guest.close()
    }
    const ticket = await branding.post('/api/tickets', {
      headers,
      multipart: { title: 'Phone alert contrast', info: 'Check the critical banner.' },
    })
    expect(ticket.ok()).toBe(true)
    const member = await browser.newContext({ baseURL, storageState: authFile('member') })
    try {
      const alert = await member.request.post('/api/pages', {
        headers,
        data: { subjectType: 'ticket', subjectId: (await ticket.json()).id, severity: 'critical' },
      })
      expect(alert.ok(), `page: ${alert.status()} ${await alert.text()}`).toBe(true)
    } finally {
      await member.close()
    }
    const before = await (await branding.get('/api/settings/branding')).json()
    const setAccent = (accent: string) =>
      branding.put('/api/settings/branding', {
        headers,
        data: { name: before.name, website: before.website ?? '', accent },
      })
    const scan = async (path: string) => {
      await ready(page, path)
      if (path === '/') {
        await expect(tabs(page).getByRole('link', { name: /^Chats \d+ unread$/ })).toBeVisible()
        await expect(page.locator('[data-page-alert]')).toBeVisible()
      }
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      return result.violations.map(({ id, nodes }) => ({ path, id, elements: nodes.map((node) => node.target) }))
    }
    const violations = []
    for (const path of ['/account#appearance', '/', '/tickets', '/conversations'])
      violations.push(...(await scan(path)))
    expect((await setAccent('violet')).ok()).toBe(true)
    try {
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
      violations.push(...(await scan('/my-tasks')))
      await expect(page.locator('html')).toHaveClass(/dark/)
      violations.push(...(await scan('/projects')))
    } finally {
      await setAccent(before.accent)
    }
    expect(violations).toEqual([])
  })

  test('an opt-in stays with its account when another signs in on the same browser', async ({ page, baseURL }) => {
    await enable(page)
    const headers = { origin: new URL(baseURL!).origin }
    for (const account of [PEOPLE.member, ADMIN]) {
      expect((await page.request.post('/api/auth/logout', { headers })).ok()).toBe(true)
      expect((await page.request.post('/api/auth/login', { headers, data: account })).ok()).toBe(true)
      await ready(page, '/')
      if (account === ADMIN) await expect(tabs(page)).toBeVisible()
      else await expect(tabs(page)).toHaveCount(0)
    }
  })
})

test('customers, guests and visitors never get team tabs or the preference', async ({ browser, page, baseURL }) => {
  const external = await browser.newContext({
    storageState: authFile('external'),
    viewport: { width: 320, height: 700 },
  })
  try {
    const customer = await external.newPage()
    await ready(customer, '/account')
    await expect(toggle(customer)).toHaveCount(0)
    await ready(customer, '/tickets')
    await expect(tabs(customer)).toHaveCount(0)
    await ready(customer, '/conversations')
    await expect(customer).toHaveURL(new URL('/', baseURL!).href)
    await expect(tabs(customer)).toHaveCount(0)
    await ready(page, '/')
    await expect(tabs(page)).toHaveCount(0)
    const guest = await page.request.post('/api/conversations', {
      headers: { origin: new URL(baseURL!).origin, 'x-forwarded-for': '203.0.113.155' },
      multipart: { subject: 'Phone guest', body: 'Hello' },
    })
    expect(guest.ok()).toBe(true)
    await ready(page, '/')
    await expect(tabs(page)).toHaveCount(0)
    await ready(page, '/account')
    await expect(page).toHaveURL(/\/auth\/login/)
    await expect(toggle(page)).toHaveCount(0)
  } finally {
    await external.close()
  }
})
