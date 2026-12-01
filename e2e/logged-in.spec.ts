import { expect, test } from '@playwright/test'

const secret = process.env.E2E_LOGIN_SECRET ?? (process.env.BASE_URL ? undefined : 'local-e2e-secret')

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

test('a new user names a household and lands on an empty home with four tabs', async ({ page }) => {
	const login = await page.request.post('/api/test/login', { headers: { 'x-e2e-login-secret': secret ?? '' } })
	expect(login.ok()).toBe(true)

	await page.goto('/')
	await expect(page.getByLabel('世帯の名前')).toBeVisible()
	await page.getByLabel('世帯の名前').fill('テスト家')
	await page.getByRole('button', { name: '世帯を作る' }).click()

	await expect(page.getByRole('heading', { name: 'テスト家' })).toBeVisible()
	const tabs = page.getByRole('navigation', { name: 'メイン' }).getByRole('link')
	await expect(tabs).toHaveText(['ホーム', '在庫', '買い物', '設定'])
	await expect(tabs.first()).toHaveAttribute('aria-current', 'page')

	await page.reload()
	await expect(page.getByLabel('世帯の名前')).toHaveCount(0)
	await expect(page.getByRole('heading', { name: 'テスト家' })).toBeVisible()

	await tabs.nth(1).click()
	await expect(page.getByRole('heading', { name: '在庫' })).toBeVisible()
	await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'page')
})

test('a user who already has a household goes straight to home on the second visit', async ({ page }) => {
	const subject = `returning-${Date.now()}`
	const headers = { 'x-e2e-login-secret': secret ?? '' }
	await page.request.post('/api/test/login', { headers, data: { subject } })
	await page.goto('/')
	await page.getByLabel('世帯の名前').fill('二回目の家')
	await page.getByRole('button', { name: '世帯を作る' }).click()
	await expect(page.getByRole('heading', { name: '二回目の家' })).toBeVisible()

	await page.context().clearCookies()
	await page.request.post('/api/test/login', { headers, data: { subject } })
	await page.goto('/')
	await expect(page.getByRole('heading', { name: '二回目の家' })).toBeVisible()
	await expect(page.getByLabel('世帯の名前')).toHaveCount(0)
})
