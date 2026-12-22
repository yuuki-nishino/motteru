import { type Page, expect, test } from '@playwright/test'
import { secret, startHousehold, tabs } from './helpers'

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

type Created = { id: string }
type InventoryItem = { id: string; name: string; quantity: number }

const SENTENCE = '牛乳2本と卵、ヨーグルトを買った。醤油を使い切った。洗剤を買い物リストに入れておいて'

async function seed(page: Page) {
	const post = async <T>(path: string, data: unknown): Promise<T> => {
		const res = await page.request.post(path, { data })
		expect(res.ok()).toBe(true)
		return res.json()
	}
	const inventory = await (await page.request.get('/api/inventory')).json()
	const category = inventory.categories[0] as { id: string; name: string }
	const store = await post<Created>('/api/stores', { name: 'ドラッグストアB' })
	const item = (name: string, unit: string, usualStoreId: string | null, minQuantity: number | null) =>
		post<Created>('/api/items', { name, unit, categoryId: category.id, usualStoreId, minQuantity })
	const milk = await item('牛乳', '本', null, null)
	const eggs = await item('卵', 'パック', null, null)
	const soy = await item('醤油', '本', null, 1)
	const detergent = await item('洗濯洗剤', '個', store.id, null)
	for (const [it, quantity] of [[eggs, 1], [soy, 1]] as const) {
		await post('/api/stock/restock', { requestId: crypto.randomUUID(), itemId: it.id, quantity, expiresOn: null })
	}
	return { category, milk, eggs, soy, detergent }
}

const quantities = async (page: Page) => {
	const inventory = await (await page.request.get('/api/inventory')).json()
	return new Map((inventory.items as InventoryItem[]).map((item) => [item.name, item.quantity]))
}

test('a typed sentence becomes a proposal, and only the rows left in after editing are applied', async ({ page }) => {
	await startHousehold(page, 'proposal')
	const { category, milk, eggs, soy, detergent } = await seed(page)

	const reply = {
		operations: [
			{ kind: 'restock', item: { kind: 'existing', itemId: milk.id }, quantity: 2, expiresOn: null },
			{ kind: 'restock', item: { kind: 'existing', itemId: eggs.id }, quantity: 1, expiresOn: null },
			{ kind: 'restock', item: { kind: 'new', name: 'ヨーグルト', categoryName: category.name }, quantity: 1, expiresOn: null },
			{ kind: 'consume', item: { kind: 'existing', itemId: soy.id }, amount: { all: true } },
			{ kind: 'addToList', item: { kind: 'existing', itemId: detergent.id }, quantity: null },
		],
	}
	await page.route('**/api/proposals/text', (route) =>
		route.continue({
			headers: {
				...route.request().headers(),
				'x-e2e-login-secret': secret ?? '',
				'x-e2e-ai-reply': Buffer.from(JSON.stringify(reply), 'utf8').toString('base64'),
			},
		}),
	)

	await page.goto('/')
	await page.locator('button.ask').click()
	const sheet = page.getByRole('dialog', { name: 'AIで更新' })
	await sheet.getByRole('textbox', { name: '入力' }).fill(SENTENCE)
	await sheet.getByRole('button', { name: 'AIに伝える' }).click()

	const confirm = page.getByRole('dialog', { name: 'AI の案の確認' })
	await expect(confirm.getByRole('button', { name: '5件を反映' })).toBeVisible()
	await expect(confirm).toContainText(SENTENCE)
	await expect(confirm.getByRole('region', { name: '補充' })).toContainText('ヨーグルト')
	await expect(confirm.getByRole('region', { name: '補充' })).toContainText('新しい品目')
	await expect(confirm.getByRole('region', { name: '消費' })).toContainText('使い切り（1本 → 0本）')
	await expect(confirm.getByRole('region', { name: '買い物リストに追加' })).toContainText('洗濯洗剤')
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)

	await confirm.getByRole('button', { name: '卵を取り込まない' }).click()
	await expect(confirm.getByRole('button', { name: '4件を反映' })).toBeVisible()
	await confirm.getByRole('button', { name: '牛乳を直す' }).click()
	await confirm.getByRole('button', { name: '増やす' }).click()
	await expect(confirm.getByText('＋3本')).toBeVisible()

	await confirm.getByRole('button', { name: '4件を反映' }).click()
	await expect(confirm).toBeHidden()

	const after = await quantities(page)
	expect(after.get('牛乳')).toBe(3)
	expect(after.get('卵')).toBe(1)
	expect(after.get('ヨーグルト')).toBe(1)
	expect(after.get('醤油')).toBe(0)

	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await expect(page.locator('ul.items li', { hasText: '牛乳' })).toContainText('3本')
	await expect(page.locator('ul.items li', { hasText: 'ヨーグルト' })).toContainText('1個')
	await expect(page.locator('ul.items li', { hasText: '卵' })).toContainText('1パック')
	await expect(page.locator('ul.items li', { hasText: '醤油' })).toContainText('0本')

	await tabs(page).getByRole('link', { name: '買い物' }).click()
	const list = page.locator('ul.shopping li')
	await expect(page.getByRole('region', { name: 'ドラッグストアB' })).toContainText('洗濯洗剤')
	await expect(list).toHaveCount(1)
})
