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

const tokyoMonthDay = () =>
	new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: '2-digit', day: '2-digit' }).format(new Date())

async function listAll(page: Page, ...itemIds: string[]) {
	const res = await page.request.post('/api/shopping', { data: { lines: itemIds.map((itemId) => ({ itemId, quantity: 1 })) } })
	expect(res.ok()).toBe(true)
}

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

	await page.route('**/api/items/*/expiry-estimate', (route) => route.fulfill({ json: { expiresOn: null, source: 'none' } }))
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
	await expect(bought).toContainText(`${tokyoMonthDay()} 購入済・E2E shopping`)
	await expect(bought.locator('.done').first()).toHaveCSS('text-decoration-line', 'line-through')
	await expect(bought.getByRole('button')).toHaveCount(0)

	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await expect(page.locator('ul.items li', { hasText: '単3電池' })).toContainText('3パック')

	await tabs(page).getByRole('link', { name: 'ホーム' }).click()
	await expect(lows).toHaveCount(2)
	await expect(lows.filter({ hasText: '卵' })).toContainText('追加済み')
})

test('the check sheet fills the expiry from the estimate once per open, and never over what was typed', async ({ page }) => {
	await startHousehold(page, 'shopping-estimate')
	const { eggs, paper } = await seed(page)
	await listAll(page, eggs.id, paper.id)
	let requests = 0
	let release: () => void = () => {}
	let gate = new Promise<void>((resolve) => (release = resolve))
	let answer = { expiresOn: '2030-01-10', source: 'ai' }
	await page.route('**/api/items/*/expiry-estimate', async (route) => {
		requests += 1
		await gate
		await route.fulfill({ json: answer })
	})

	await page.goto('/shopping')
	await page.getByRole('button', { name: '卵を買った' }).click()
	const sheet = page.getByRole('dialog', { name: '卵を補充' })
	await expect(sheet).toContainText('期限を推定中…')
	await sheet.getByLabel(/^期限/).fill('2030-02-02')
	release()
	await expect(sheet).not.toContainText('期限を推定中…')
	await expect(sheet.getByLabel(/^期限/)).toHaveValue('2030-02-02')
	await expect(sheet.locator('.ai')).toHaveCount(0)
	expect(requests).toBe(1)
	await sheet.getByRole('button', { name: 'やめる' }).click()

	answer = { expiresOn: '2030-01-10', source: 'learned' }
	gate = Promise.resolve()
	await page.getByRole('button', { name: 'トイレットペーパーを買った' }).click()
	const next = page.getByRole('dialog', { name: 'トイレットペーパーを補充' })
	await expect(next.getByLabel(/^期限/)).toHaveValue('2030-01-10')
	await expect(next.locator('.ai')).toHaveText('前回から')
	expect(requests).toBe(2)
	await expectNoOverflow(page)
	await next.getByRole('button', { name: '補充する' }).click()
	await expect(next).toBeHidden()
	const detail = await (await page.request.get(`/api/items/${paper.id}`)).json()
	expect(detail.nearestExpiresOn).toBe('2030-01-10')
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

test('store sections collapse and stay collapsed, empty stores stay, and a store can be added at the bottom', async ({ page }) => {
	await startHousehold(page, 'shopping-sections')
	const { eggs } = await seed(page)
	await listAll(page, eggs.id)

	await page.goto('/shopping')
	await expect(group(page, 'スーパーA')).toContainText('卵')
	await expect(group(page, 'ドラッグストアB')).toContainText('この店で買うものはありません')
	await expect(group(page, 'ドラッグストアB')).toContainText('0件')
	await expect(group(page, '店未設定')).toContainText('この店で買うものはありません')

	const toggle = group(page, 'スーパーA').getByRole('button', { name: 'スーパーA' })
	await expect(toggle).toHaveAttribute('aria-expanded', 'true')
	await toggle.click()
	await expect(toggle).toHaveAttribute('aria-expanded', 'false')
	await expect(group(page, 'スーパーA')).not.toContainText('卵')
	await expect(group(page, 'スーパーA')).toContainText('1件')

	await page.reload()
	await expect(group(page, 'スーパーA').getByRole('button', { name: 'スーパーA' })).toHaveAttribute('aria-expanded', 'false')
	await group(page, 'スーパーA').getByRole('button', { name: 'スーパーA' }).click()
	await expect(group(page, 'スーパーA')).toContainText('卵')

	await page.getByRole('button', { name: '＋ 店を追加' }).click()
	await expect(page.getByRole('button', { name: '追加する' })).toBeDisabled()
	await page.getByLabel('店の名前').fill('コンビニ')
	await page.getByRole('button', { name: '追加する' }).click()
	await expect(group(page, 'コンビニ')).toContainText('この店で買うものはありません')
	await expect(group(page, '店未設定')).toBeVisible()
	await expectNoOverflow(page)
})

test('the store sheet changes the usual store, can add a store, and reverts when the server fails', async ({ page }) => {
	await startHousehold(page, 'shopping-sheet')
	const { eggs } = await seed(page)
	await listAll(page, eggs.id)

	await page.goto('/shopping')
	await page.getByRole('button', { name: '卵の店を変える' }).click()
	const sheet = page.getByRole('dialog', { name: '卵の店' })
	await expect(sheet.getByRole('button', { name: 'スーパーA' })).toHaveAttribute('aria-current', 'true')
	await expectNoOverflow(page)
	const saved = page.waitForResponse((res) => res.request().method() === 'PUT' && res.url().endsWith('/store'))
	await sheet.getByRole('button', { name: 'ドラッグストアB' }).click()
	await expect(sheet).toBeHidden()
	await expect(group(page, 'ドラッグストアB')).toContainText('卵')
	await expect(group(page, 'スーパーA')).not.toContainText('卵')
	await saved
	await page.reload()
	await expect(group(page, 'ドラッグストアB')).toContainText('卵')

	await page.getByRole('button', { name: '卵の店を変える' }).click()
	await sheet.getByRole('button', { name: '＋ 店を追加' }).click()
	await sheet.getByLabel('店の名前').fill('コンビニ')
	await sheet.getByRole('button', { name: '追加する' }).click()
	await expect(sheet).toBeHidden()
	await expect(group(page, 'コンビニ')).toContainText('卵')

	await page.route('**/api/items/*/store', (route) => route.fulfill({ status: 500, body: '{}' }))
	await page.getByRole('button', { name: '卵の店を変える' }).click()
	await sheet.getByRole('button', { name: '店未設定' }).click()
	await expect(page.getByRole('alert')).toContainText('更新できませんでした')
	await expect(group(page, 'コンビニ')).toContainText('卵')
	await expect(group(page, '店未設定')).not.toContainText('卵')
	await page.unroute('**/api/items/*/store')

	await page.getByRole('button', { name: '卵の店を変える' }).click()
	await sheet.getByRole('button', { name: '店未設定' }).click()
	await expect(group(page, '店未設定')).toContainText('卵')
	const item = await (await page.request.get(`/api/items/${eggs.id}`)).json()
	expect(item.item.usualStoreId).toBeNull()
})

test('dragging the handle moves a row to another store, even a collapsed one', async ({ page }) => {
	await startHousehold(page, 'shopping-drag')
	const { eggs, paper } = await seed(page)
	await listAll(page, eggs.id, paper.id)

	await page.goto('/shopping')
	await group(page, 'ドラッグストアB').getByRole('button', { name: 'ドラッグストアB' }).click()
	await expect(group(page, 'ドラッグストアB')).not.toContainText('トイレットペーパー')

	const handle = page.getByRole('button', { name: '卵の店を変える' })
	const from = await handle.boundingBox()
	const target = await group(page, 'ドラッグストアB').boundingBox()
	if (!from || !target) throw new Error('no layout')
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
	await page.mouse.down()
	await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
	await expect(page.locator('.drag-ghost')).toContainText('卵')
	await expect(group(page, 'ドラッグストアB')).toHaveClass(/drop-over/)
	await page.mouse.up()

	await expect(page.locator('.drag-ghost')).toHaveCount(0)
	await expect(page.getByRole('dialog')).toBeHidden()
	await expect(group(page, 'スーパーA')).not.toContainText('卵')
	await expect(group(page, 'ドラッグストアB')).toContainText('2件')
	await group(page, 'ドラッグストアB').getByRole('button', { name: 'ドラッグストアB' }).click()
	await expect(group(page, 'ドラッグストアB')).toContainText('卵')
	await expect(group(page, 'ドラッグストアB')).toContainText('トイレットペーパー')

	const detail = await (await page.request.get(`/api/items/${eggs.id}`)).json()
	expect(detail.item.usualStoreId).not.toBeNull()
	await expectNoOverflow(page)
})
