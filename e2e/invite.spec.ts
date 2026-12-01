import { type Browser, type Page, expect, test } from '@playwright/test'

const secret = process.env.E2E_LOGIN_SECRET ?? (process.env.BASE_URL ? undefined : 'local-e2e-secret')
const headers = { 'x-e2e-login-secret': secret ?? '' }

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

const fresh = (prefix: string) => `${prefix}-${crypto.randomUUID()}`

async function signIn(browser: Browser, subject: string): Promise<Page> {
	const context = await browser.newContext()
	await context.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }))
	const login = await context.request.post('/api/test/login', { headers, data: { subject } })
	expect(login.ok()).toBe(true)
	return context.newPage()
}

async function createHousehold(page: Page, name: string) {
	await page.goto('/')
	await page.getByLabel('世帯の名前').fill(name)
	await page.getByRole('button', { name: '世帯を作る' }).click()
	await expect(page.getByRole('heading', { name })).toBeVisible()
}

async function inviteLink(page: Page): Promise<string> {
	await page.getByRole('navigation', { name: 'メイン' }).getByRole('link', { name: '設定' }).click()
	await page.getByRole('button', { name: '＋ メンバーを招待' }).click()
	const input = page.getByLabel('招待リンク')
	await expect(input).toBeVisible()
	return input.inputValue()
}

test('a family member joins through an invite link and an expired link says so', async ({ browser }) => {
	const a = await signIn(browser, fresh('alice'))
	await createHousehold(a, 'みんなの家')
	const first = new URL(await inviteLink(a))
	expect(first.pathname).toMatch(/^\/invite\/[\w-]+$/)

	const b = await signIn(browser, fresh('bobby'))
	await b.goto(first.pathname)
	await expect(b.getByRole('heading', { name: 'みんなの家' })).toBeVisible()
	await expect(b).toHaveURL((url) => url.pathname === '/')

	await b.getByRole('navigation', { name: 'メイン' }).getByRole('link', { name: '設定' }).click()
	const members = b.locator('.row', { has: b.locator('.av') })
	await expect(members).toHaveCount(2)
	await expect(members.nth(0)).toContainText('E2E alice')
	await expect(members.nth(0)).toContainText('管理者')
	await expect(members.nth(1)).toContainText('E2E bobby')
	await expect(members.nth(1)).toContainText('あなた')

	await a.reload()
	await a.getByRole('navigation', { name: 'メイン' }).getByRole('link', { name: '設定' }).click()
	await expect(a.locator('.row', { has: a.locator('.av') })).toHaveCount(2)

	const second = new URL(await inviteLink(a))
	const token = second.pathname.split('/').pop()
	const expired = await a.request.post('/api/test/invitations/expire', { headers, data: { token } })
	expect(expired.ok()).toBe(true)

	const late = await signIn(browser, fresh('carol'))
	await late.goto(second.pathname)
	await expect(late.getByText('期限が切れています')).toBeVisible()
	await expect(late.getByRole('link', { name: 'ホームへ' })).toBeVisible()
})

test('an invite link shows a login prompt to a signed-out visitor', async ({ page }) => {
	await page.goto('/invite/some-token')
	await expect(page.getByRole('heading', { name: '招待されています' })).toBeVisible()
	await expect(page.getByRole('link', { name: 'Google でログインして参加' })).toHaveAttribute(
		'href',
		'/api/auth/google/login?next=/invite/some-token',
	)
})

test('renaming the household updates the header, and logging out returns to the login screen', async ({ browser }) => {
	const page = await signIn(browser, fresh('dave'))
	await createHousehold(page, '旧い名前')
	await page.getByRole('navigation', { name: 'メイン' }).getByRole('link', { name: '設定' }).click()
	await page.getByLabel('世帯の名前').fill('新しい名前')
	await page.getByRole('button', { name: '保存' }).click()
	await page.getByRole('navigation', { name: 'メイン' }).getByRole('link', { name: 'ホーム' }).click()
	await expect(page.getByRole('heading', { name: '新しい名前' })).toBeVisible()

	await page.getByRole('navigation', { name: 'メイン' }).getByRole('link', { name: '設定' }).click()
	await page.getByRole('button', { name: 'ログアウト' }).click()
	await expect(page.getByRole('link', { name: 'Google でログイン' })).toBeVisible()
	await page.reload()
	await expect(page.getByRole('link', { name: 'Google でログイン' })).toBeVisible()
})
