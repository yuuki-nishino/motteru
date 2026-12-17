import { type Page, expect, test } from '@playwright/test'
import { addItem, secret, startHousehold, tabs } from './helpers'

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

const tokyoTomorrow = () =>
	new Date(Date.now() + 33 * 60 * 60 * 1000).toISOString().slice(0, 10)

async function addLot(page: Page, fields: { quantity: string; expiresOn?: string }) {
	await page.getByRole('button', { name: '＋ 買ったまとまりを追加' }).click()
	await page.getByLabel(/^個数/).fill(fields.quantity)
	if (fields.expiresOn) await page.getByLabel(/^期限/).fill(fields.expiresOn)
	await page.getByRole('button', { name: '追加', exact: true }).click()
	await expect(page.locator('ul.lots > li').first()).toBeVisible()
}

test('home shows tomorrow expiry and a short essential, and the row opens the detail', async ({ page }) => {
	await startHousehold(page, 'home')
	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await addItem(page, { name: '絹豆腐', category: '生鮮食品', unit: 'パック' })
	await addItem(page, { name: '乾麺', category: '生鮮食品', unit: '袋' })
	await addItem(page, { name: 'トイレットペーパー', category: '日用品', unit: '袋', min: '2' })

	await page.getByRole('button', { name: '絹豆腐の詳細' }).click()
	await addLot(page, { quantity: '1', expiresOn: tokyoTomorrow() })
	await page.getByRole('link', { name: '在庫一覧に戻る' }).click()
	await page.getByRole('button', { name: '乾麺の詳細' }).click()
	await addLot(page, { quantity: '1' })
	await page.getByRole('link', { name: '在庫一覧に戻る' }).click()
	await page.getByRole('button', { name: 'トイレットペーパーを増やす' }).click()
	await expect(page.locator('ul.items li', { hasText: 'トイレットペーパー' })).toContainText('1袋')

	await tabs(page).getByRole('link', { name: 'ホーム' }).click()
	const expiring = page.locator('ul.expiring li')
	await expect(expiring).toHaveCount(1)
	await expect(expiring.first()).toContainText('絹豆腐')
	await expect(expiring.first()).toContainText('1パック')
	await expect(expiring.first()).toContainText('明日まで')
	await expect(page.locator('ul.expiring')).not.toContainText('乾麺')

	const lows = page.locator('ul.lows li')
	await expect(lows).toHaveCount(1)
	await expect(lows.first()).toContainText('トイレットペーパー')
	await expect(lows.first()).toContainText('残り 1 ／ 最低 2袋')
	await expect(lows.first().getByRole('button', { name: 'リストに追加' })).toBeEnabled()
	await expect(page.getByRole('button', { name: /牛乳2本買った/ })).toBeEnabled()

	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)

	await expiring.first().getByRole('button').click()
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/)
	await expect(page.getByRole('heading', { name: '絹豆腐' })).toBeVisible()
})

test('home shows empty states for a new household', async ({ page }) => {
	await startHousehold(page, 'home-empty')
	await expect(page.getByText('期限が近いものはありません。')).toBeVisible()
	await expect(page.getByText('残りわずかの必需品はありません。')).toBeVisible()
})

test('a long unbroken item name wraps inside its row and stays clear of the pill and the button', async ({ page }) => {
	await startHousehold(page, 'home-long')
	const inventory = await (await page.request.get('/api/inventory')).json()
	const created = await page.request.post('/api/items', {
		data: { name: 'A'.repeat(55), unit: '個', categoryId: inventory.categories[0].id, usualStoreId: null, minQuantity: 99 },
	})
	expect(created.status()).toBe(201)
	const { id } = await created.json()
	const restock = await page.request.post('/api/stock/restock', {
		data: { requestId: crypto.randomUUID(), itemId: id, quantity: 1, expiresOn: tokyoTomorrow() },
	})
	expect(restock.ok()).toBe(true)

	await page.goto('/')
	await expect(page.locator('ul.expiring li')).toHaveCount(1)
	await expect(page.locator('ul.lows li')).toHaveCount(1)
	const rows = await page.evaluate(() =>
		[...document.querySelectorAll('ul.expiring li, ul.lows li')].map((li) => {
			const name = li.querySelector('.nm')!
			const trailing = li.querySelector('.pill, button.btn')!
			return {
				scrollWidth: name.scrollWidth,
				clientWidth: name.clientWidth,
				nameRight: name.getBoundingClientRect().right,
				trailingLeft: trailing.getBoundingClientRect().left,
			}
		}),
	)
	expect(rows).toHaveLength(2)
	for (const measured of rows) {
		expect(measured.scrollWidth).toBeLessThanOrEqual(measured.clientWidth)
		expect(measured.nameRight).toBeLessThanOrEqual(measured.trailingLeft)
	}
})
