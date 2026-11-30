import { expect, test } from '@playwright/test'

test('shows the login screen when not logged in', async ({ page }) => {
	await page.goto('/')
	await expect(page.getByRole('heading', { name: 'motteru' })).toBeVisible()
	await expect(page.getByRole('link', { name: 'Google でログイン' })).toBeVisible()
	await expect(page.getByRole('navigation', { name: 'メイン' })).toHaveCount(0)
})

test('the login button sends the browser to Google with client_id, code_challenge and redirect_uri', async ({
	page,
	baseURL,
}) => {
	await page.context().route('https://accounts.google.com/**', (route) => route.abort())
	await page.goto('/')
	const authRequest = page.waitForRequest((r) => r.url().startsWith('https://accounts.google.com/o/oauth2/v2/auth'))
	await page.getByRole('link', { name: 'Google でログイン' }).click()
	const url = new URL((await authRequest).url())
	expect(url.pathname).toBe('/o/oauth2/v2/auth')
	expect(url.searchParams.get('client_id')).toMatch(/\.apps\.googleusercontent\.com$/)
	expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/)
	expect(url.searchParams.get('code_challenge_method')).toBe('S256')
	expect(url.searchParams.get('redirect_uri')).toBe(`${new URL(baseURL ?? '').origin}/api/auth/google/callback`)
})

test('/api/me answers 401 without a session', async ({ request }) => {
	const res = await request.get('/api/me')
	expect(res.status()).toBe(401)
})
