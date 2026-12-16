import { type Page, expect, test } from '@playwright/test'
import { secret, startHousehold, tabs } from './helpers'

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

type Created = { id: string }

async function seed(page: Page) {
	const post = async <T>(path: string, data: unknown): Promise<T> => {
		const res = await page.request.post(path, { data })
		expect(res.ok()).toBe(true)
		return res.json()
	}
	const inventory = await (await page.request.get('/api/inventory')).json()
	const categoryId = inventory.categories[0].id
	const superA = await post<Created>('/api/stores', { name: 'スーパーA' })
	const drug = await post<Created>('/api/stores', { name: 'ドラッグストアB' })
	const item = (name: string, unit: string, usualStoreId: string | null, minQuantity: number | null) =>
		post<Created>('/api/items', { name, unit, categoryId, usualStoreId, minQuantity })
	const eggs = await item('卵', 'パック', superA.id, 2)
	const paper = await item('トイレットペーパー', '袋', drug.id, 2)
	const battery = await item('単3電池', 'パック', null, null)
	await post('/api/stock/restock', { requestId: crypto.randomUUID(), itemId: battery.id, quantity: 1, expiresOn: null })
	return { eggs, paper, battery }
}

const group = (page: Page, name: string) => page.getByRole('region', { name })
const listRow = (page: Page, name: string) => page.locator('ul.shopping li', { hasText: name })

async function expectNoOverflow(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)
}

test('items added from home and the inventory selection group by store, and checking one restocks it', async ({ page }) => {
	await startHousehold(page, 'shopping')
	await seed(page)

	await page.goto('/')
	const lows = page.locator('ul.lows li')
	await expect(lows).toHaveCount(2)
	await lows.filter({ hasText: '卵' }).getByRole('button', { name: 'リストに追加' }).click()
	await expect(lows.filter({ hasText: '卵' })).toContainText('追加済み')
	await expect(lows.filter({ hasText: '卵' }).getByRole('button')).toHaveCount(0)
	await lows.filter({ hasText: 'トイレットペーパー' }).getByRole('button', { name: 'リストに追加' }).click()
	await expect(lows.filter({ hasText: 'トイレットペーパー' })).toContainText('追加済み')

	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await page.getByRole('button', { name: '選択', exact: true }).click()
	await page.getByRole('button', { name: '単3電池を選択' }).click()
	await page.getByRole('button', { name: '買い物リストへ追加' }).click()
	await expect(page.getByRole('status')).toContainText('1品目を買い物リストに追加しました。')

	await tabs(page).getByRole('link', { name: '買い物' }).click()
	await expect(group(page, 'スーパーA')).toContainText('卵')
	await expect(group(page, 'スーパーA')).toContainText('2パック')
	await expect(group(page, 'ドラッグストアB')).toContainText('トイレットペーパー')
	await expect(group(page, '店未設定')).toContainText('単3電池')
	await expect(group(page, '店未設定')).toContainText('1パック')
	await expect(group(page, '店未設定')).toContainText('残り1パック')
	await expectNoOverflow(page)

	await page.getByRole('button', { name: 'まとめて' }).click()
	await expect(page.locator('ul.shopping li')).toHaveCount(3)
	await page.getByRole('button', { name: '店ごと' }).click()

	await page.getByRole('button', { name: '単3電池を買った' }).click()
	const sheet = page.getByRole('dialog', { name: '単3電池を補充' })
	await expect(sheet).toContainText('1パック')
	await expect(sheet.getByLabel(/^期限/)).toHaveValue('')
	await sheet.getByRole('button', { name: '増やす' }).click()
	await expect(sheet).toContainText('2パック')
	await expectNoOverflow(page)
	await sheet.getByRole('button', { name: '補充する' }).click()
	await expect(sheet).toBeHidden()

	const bought = listRow(page, '単3電池')
	await expect(bought).toContainText('補充済み')
	await expect(bought.locator('.done').first()).toHaveCSS('text-decoration-line', 'line-through')
	await expect(bought.getByRole('button')).toHaveCount(0)

	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await expect(page.locator('ul.items li', { hasText: '単3電池' })).toContainText('3パック')

	await tabs(page).getByRole('link', { name: 'ホーム' }).click()
	await expect(lows).toHaveCount(2)
	await expect(lows.filter({ hasText: '卵' })).toContainText('追加済み')
})

test('cancelling the sheet changes nothing, and a row can be taken off the list', async ({ page }) => {
	await startHousehold(page, 'shopping-cancel')
	const { eggs } = await seed(page)
	const added = await page.request.post('/api/shopping', { data: { lines: [{ itemId: eggs.id, quantity: 3 }] } })
	expect(added.ok()).toBe(true)

	await page.goto('/shopping')
	await expect(listRow(page, '卵')).toContainText('3パック')
	await page.getByRole('button', { name: '卵を買った' }).click()
	await page.getByRole('dialog', { name: '卵を補充' }).getByRole('button', { name: 'やめる' }).click()
	await expect(page.getByRole('dialog')).toBeHidden()
	await expect(listRow(page, '卵')).not.toContainText('補充済み')

	await page.getByRole('button', { name: '卵を外す' }).click()
	await expect(page.getByText('買い物リストは空です。ホームや在庫から追加できます。')).toBeVisible()

	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await expect(page.locator('ul.items li', { hasText: '卵' })).toContainText('0パック')
})

test('the item detail adds to the list once and then shows it as added', async ({ page }) => {
	await startHousehold(page, 'shopping-detail')
	const { paper } = await seed(page)

	await page.goto(`/inventory/${paper.id}`)
	await page.getByRole('button', { name: '買い物リストへ' }).click()
	await expect(page.getByRole('button', { name: '追加済み' })).toBeDisabled()

	await tabs(page).getByRole('link', { name: '買い物' }).click()
	await expect(group(page, 'ドラッグストアB')).toContainText('トイレットペーパー')
	await expect(group(page, 'ドラッグストアB')).toContainText('2袋')
})
