import { type Page, expect, test } from '@playwright/test'
import { addDays, todayInTokyo } from '../src/shared/stock'
import { secret, startHousehold } from './helpers'

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

type Created = { id: string }
type ShoppingEntry = { id: string; itemId: string }

const RECEIPT_PHOTO = 'e2e/fixtures/receipt.jpg'

async function seed(page: Page) {
	const post = async <T>(path: string, data: unknown): Promise<T> => {
		const res = await page.request.post(path, { data })
		expect(res.ok()).toBe(true)
		return res.json()
	}
	const inventory = await (await page.request.get('/api/inventory')).json()
	const categoryId = inventory.categories[0].id as string
	const item = (name: string, unit: string) =>
		post<Created>('/api/items', { name, unit, categoryId, usualStoreId: null, minQuantity: null })
	const eggs = await item('卵', 'パック')
	const milk = await item('牛乳', '本')

	await post('/api/shopping', { lines: [eggs.id, milk.id].map((itemId) => ({ itemId, quantity: 1 })) })
	const { entries } = (await (await page.request.get('/api/shopping')).json()) as { entries: ShoppingEntry[] }
	const eggsEntry = entries.find((entry) => entry.itemId === eggs.id)
	expect(eggsEntry).toBeDefined()
	// 卵は今さっき買い物リストで「買った」にしたので、レシートの案では「補充済み」になる。
	await post(`/api/shopping/${eggsEntry?.id}/check`, { requestId: crypto.randomUUID(), quantity: 1, expiresOn: null })
	return { eggs, milk }
}

test('a receipt photo becomes restock proposals, marks what the list already bought, and applies with the chosen purchase date', async ({ page }) => {
	await startHousehold(page, 'receipt')
	const { eggs, milk } = await seed(page)

	const reply = {
		purchasedOn: null,
		lines: [
			{ receiptName: 'たまご', item: { kind: 'existing', itemId: eggs.id }, quantity: 1, expiresOn: null },
			{ receiptName: 'ギュウニュウ', item: { kind: 'existing', itemId: milk.id }, quantity: 2, expiresOn: null },
		],
	}
	let sentContentType: string | undefined
	await page.route('**/api/proposals/receipt', (route) => {
		sentContentType = route.request().headers()['content-type']
		return route.continue({
			headers: {
				...route.request().headers(),
				'x-e2e-login-secret': secret ?? '',
				'x-e2e-ai-reply': Buffer.from(JSON.stringify(reply), 'utf8').toString('base64'),
			},
		})
	})

	await page.goto('/')
	await page.locator('button.ask').click()
	const sheet = page.getByRole('dialog', { name: 'AIで更新' })
	// キーボードに隠れないよう、レシートの入口は見出しの横に1つだけ置き、押すと撮るか選ぶかを出す。
	await expect(sheet.getByRole('button', { name: '写真を撮る' })).toHaveCount(0)
	await sheet.getByRole('button', { name: 'レシートで登録' }).click()
	const pick = sheet.getByRole('group', { name: 'レシートの写真' })
	await expect(pick.getByRole('button', { name: '写真を撮る' })).toBeVisible()
	await expect(pick.getByRole('button', { name: 'アルバムから選ぶ' })).toBeVisible()
	// アルバムの入力には capture を付けない。付けると iPhone でカメラしか開かない。
	await expect(sheet.getByLabel('アルバムのレシート')).not.toHaveAttribute('capture')
	await expect(sheet.getByLabel('カメラで撮るレシート')).toHaveAttribute('capture', 'environment')
	await sheet.getByLabel('アルバムのレシート').setInputFiles(RECEIPT_PHOTO)

	const confirm = page.getByRole('dialog', { name: 'AI の案の確認' })
	await expect(confirm.getByRole('button', { name: '2件を反映' })).toBeVisible()
	expect(sentContentType).toBe('image/jpeg')

	const restocks = confirm.getByRole('region', { name: '補充' })
	await expect(restocks.locator('li', { hasText: '卵' })).toContainText('補充済み')
	await expect(restocks.locator('li', { hasText: '牛乳' })).not.toContainText('補充済み')
	await expect(restocks.locator('li', { hasText: '卵' })).toContainText('二重に補充しないなら外してください')

	const today = todayInTokyo(new Date())
	const purchasedOn = addDays(today, -3)
	const date = confirm.getByLabel('購入日')
	await expect(date).toHaveValue(today)
	await expect(date).toHaveAttribute('max', today)
	await date.fill(purchasedOn)

	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)

	await confirm.getByRole('button', { name: '卵を取り込まない' }).click()
	await confirm.getByRole('button', { name: '1件を反映' }).click()
	await expect(confirm).toBeHidden()

	const detail = (await (await page.request.get(`/api/items/${milk.id}`)).json()) as { quantity: number; lots: { purchasedOn: string }[] }
	expect(detail.quantity).toBe(2)
	expect(detail.lots.map((lot) => lot.purchasedOn)).toEqual([purchasedOn])
	const eggsDetail = (await (await page.request.get(`/api/items/${eggs.id}`)).json()) as { quantity: number }
	expect(eggsDetail.quantity).toBe(1)

	await page.goto('/shopping')
	const milkRow = page.locator('ul.shopping li', { hasText: '牛乳' })
	await expect(milkRow).toContainText('購入済')
	await expect(milkRow.locator('.done').first()).toHaveCSS('text-decoration-line', 'line-through')
})

test('a receipt line remapped to an item the list just bought gets the restocked mark', async ({ page }) => {
	await startHousehold(page, 'receipt-remap')
	await seed(page)
	const inventory = await (await page.request.get('/api/inventory')).json()
	// AI が卵の行を新しい品目と読み、ユーザーが「卵」に当てはめ直す。
	const reply = {
		purchasedOn: null,
		lines: [{ receiptName: 'タマゴMS', item: { kind: 'new', name: 'タマゴMS', categoryName: inventory.categories[0].name }, quantity: 1, expiresOn: null }],
	}
	await page.route('**/api/proposals/receipt', (route) =>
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
	await sheet.getByRole('button', { name: 'レシートで登録' }).click()
	await sheet.getByLabel('アルバムのレシート').setInputFiles(RECEIPT_PHOTO)

	const confirm = page.getByRole('dialog', { name: 'AI の案の確認' })
	const row = confirm.getByRole('region', { name: '補充' }).locator('li').first()
	await expect(row).not.toContainText('補充済み')
	await confirm.getByRole('button', { name: 'タマゴMSを直す' }).click()
	await confirm.getByLabel('当てはめ直す').selectOption({ label: '卵' })
	await expect(row).toContainText('補充済み')
	await expect(row).toContainText('二重に補充しないなら外してください')
})
