import { expect, test } from '@playwright/test'
import { authFile, call } from '../helpers'

test('the logo on the sign-in page leads to the website set in Branding', async ({ browser, baseURL }) => {
  const admin = await browser.newContext({ storageState: authFile('admin') })
  const brand = { name: '', accent: 'cobalt' }
  const save = (website: string) =>
    call(admin.request, baseURL!, 'PUT', '/api/settings/branding', { ...brand, website })
  const visitor = await browser.newContext()
  const page = await visitor.newPage()
  const logo = page.getByRole('link', { name: 'Tenzi', exact: true })

  await page.goto('/auth/login')
  await expect(logo).toHaveAttribute('href', '/')

  expect((await save('https://www.example.com')).ok()).toBe(true)
  try {
    await page.goto('/auth/login')
    await expect(logo).toHaveAttribute('href', 'https://www.example.com')
  } finally {
    await save('')
  }
  await admin.close()
  await visitor.close()
})
