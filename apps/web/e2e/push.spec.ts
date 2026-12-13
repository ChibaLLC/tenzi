import { expect, test } from '@playwright/test'
import { authFile } from './helpers'

test.use({ storageState: authFile('admin'), userAgent: 'Mozilla/5.0 Gecko/20100101 Firefox/135.0' })

test('push setup distinguishes a browser refusal from a subscription save failure and supports retry', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
    let active = false
    const subscription = {
      options: { applicationServerKey: null },
      toJSON: () => ({ endpoint: 'https://example.com/push' }),
      unsubscribe: () => {
        throw new Error('must not discard the existing subscription')
      },
    }
    const registration = {
      active: { state: 'activated' },
      pushManager: {
        getSubscription: async () => (active ? subscription : null),
        subscribe: async () => {
          active = true
          throw new DOMException('Push subscription failed', 'AbortError')
        },
      },
    }
    Object.assign(navigator.serviceWorker, {
      getRegistration: async () => undefined,
      register: async () => registration,
    })
  })
  let saves = 0
  await page.route('**/api/push/subscriptions', (route) =>
    route.fulfill({ status: ++saves === 1 ? 503 : 200, json: {} }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: /^Notifications/ }).click()
  const panel = page.getByRole('dialog', { name: 'Notifications' })
  const enable = panel.getByRole('button', { name: 'Turn on' })
  await enable.click()
  await expect(panel).toContainText('Mozilla’s push service')
  await enable.click()
  await expect(panel).toContainText('HTTP 503')
  await enable.click()
  await expect(panel).not.toContainText('Get notified when Tenzi is closed')
  expect(saves).toBe(2)
})
