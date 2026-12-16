import { execFileSync } from 'node:child_process'
import { type Page, expect, test } from '@playwright/test'
import { addItem, secret, startHousehold, tabs } from './helpers'

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')
test.describe.configure({ mode: 'serial' })

const row = (page: Page, name: string) => page.locator('ul.items li', { hasText: name })
const lots = (page: Page) => page.locator('ul.lots > li')

async function openInventory(page: Page) {
	await tabs(page).getByRole('link', { name: '在庫' }).click()
}

async function addLot(page: Page, fields: { quantity: string; expiresOn?: string }) {
	await page.getByRole('button', { name: '＋ 買ったまとまりを追加' }).click()
	await page.getByLabel(/^個数/).fill(fields.quantity)
	if (fields.expiresOn) await page.getByLabel(/^期限/).fill(fields.expiresOn)
	await page.getByRole('button', { name: '追加', exact: true }).click()
}

async function expectNoOverflow(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)
}

test('milk with two expiry dates loses from the nearer lot, and the minus stops at zero', async ({ page }) => {
	await startHousehold(page, 'stock-milk')
	await openInventory(page)
	await addItem(page, { name: '牛乳', category: '生鮮食品', unit: '本', min: '2' })

	await page.getByRole('button', { name: '牛乳の詳細' }).click()
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/)
	await expect(page.getByRole('button', { name: '牛乳を減らす' })).toBeDisabled()
	await addLot(page, { quantity: '2', expiresOn: '2030-01-20' })
	await expect(lots(page)).toHaveCount(1)
	await addLot(page, { quantity: '2', expiresOn: '2030-01-05' })
	await expect(lots(page)).toHaveCount(2)
	await expect(lots(page).first()).toContainText('1月5日まで')
	await expect(lots(page).first()).toContainText('2本')
	await expectNoOverflow(page)

	await page.getByRole('link', { name: '在庫一覧に戻る' }).click()
	await expect(row(page, '牛乳')).toContainText('4本')
	await expect(row(page, '牛乳')).toContainText('1月5日まで')

	await page.getByRole('button', { name: '牛乳を増やす' }).click()
	await expect(row(page, '牛乳')).toContainText('5本')
	await page.getByRole('button', { name: '牛乳を減らす' }).click()
	await expect(row(page, '牛乳')).toContainText('4本')

	await page.getByRole('button', { name: '牛乳の詳細' }).click()
	await expect(page.locator('.big')).toHaveText('4 本')
	await expect(lots(page)).toHaveCount(3)
	await expect(lots(page).nth(0)).toContainText('1月5日まで')
	await expect(lots(page).nth(0)).toContainText('1本')
	await expect(lots(page).nth(1)).toContainText('1月20日まで')
	await expect(lots(page).nth(1)).toContainText('2本')
	await expect(lots(page).nth(2)).toContainText('期限なし')
	await expect(lots(page).nth(2)).toContainText('1本')

	await page.getByRole('button', { name: /^.*1月5日まで）を直す$/ }).click()
	await page.getByLabel(/^個数/).fill('0')
	await page.getByRole('button', { name: '保存' }).click()
	await expect(lots(page)).toHaveCount(2)
	await expect(page.locator('.big')).toHaveText('3 本')

	await page.getByRole('button', { name: '使い切った' }).click()
	await expect(page.locator('.big')).toHaveText('0 本')
	await expect(page.getByRole('button', { name: '牛乳を減らす' })).toBeDisabled()
	await expect(page.getByRole('button', { name: '使い切った' })).toBeDisabled()

	await page.getByRole('link', { name: '在庫一覧に戻る' }).click()
	await expect(row(page, '牛乳')).toContainText('0本')
	await expect(page.getByRole('button', { name: '牛乳を減らす' })).toBeDisabled()
	await page.getByRole('button', { name: '牛乳を増やす' }).click()
	await expect(row(page, '牛乳')).toContainText('1本')
	await expect(page.getByRole('button', { name: '牛乳を減らす' })).toBeEnabled()
})

test('the detail opened right after a slow minus waits for the write and shows the new quantity', async ({ page }) => {
	await startHousehold(page, 'stock-slow-write')
	await openInventory(page)
	await addItem(page, { name: '牛乳', category: '生鮮食品', unit: '本' })
	for (let i = 1; i <= 5; i++) {
		await page.getByRole('button', { name: '牛乳を増やす' }).click()
		await expect(row(page, '牛乳')).toContainText(`${i}本`)
	}

	await page.route('**/api/stock/consume', async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 800))
		await route.continue()
	})
	await page.getByRole('button', { name: '牛乳を減らす' }).click()
	await page.getByRole('button', { name: '牛乳の詳細' }).click()
	await expect(page.getByRole('heading', { name: '牛乳' })).toBeVisible()
	await expect(page.locator('.big')).toHaveText('4 本')
})

test('the detail address works on a direct open, with back and forward, and an unknown item returns to the list', async ({ page }) => {
	await startHousehold(page, 'stock-route')
	await openInventory(page)
	await addItem(page, { name: '卵', category: '生鮮食品', unit: 'パック' })
	await page.getByRole('button', { name: '卵の詳細' }).click()
	await expect(page.getByRole('heading', { name: '卵' })).toBeVisible()
	const detailUrl = page.url()
	expect(detailUrl).toMatch(/\/inventory\/[0-9a-f-]{36}$/)
	await expect(tabs(page).getByRole('link', { name: '在庫' })).toHaveAttribute('aria-current', 'page')

	await page.reload()
	await expect(page.getByRole('heading', { name: '卵' })).toBeVisible()

	await page.goBack()
	await expect(page).toHaveURL(/\/inventory$/)
	await expect(page.getByRole('button', { name: '卵の詳細' })).toBeVisible()
	await page.goForward()
	await expect(page.getByRole('heading', { name: '卵' })).toBeVisible()

	await tabs(page).getByRole('link', { name: '設定' }).click()
	await page.goBack()
	await expect(page.getByRole('heading', { name: '卵' })).toBeVisible()

	await page.goto('/inventory/00000000-0000-4000-8000-000000000000')
	await expect(page).toHaveURL(/\/inventory$/)
	await expect(page.getByRole('button', { name: '卵の詳細' })).toBeVisible()
})

test('items sort by nearest expiry, long names wrap, and the controls stay reachable at 390px', async ({ page }) => {
	await startHousehold(page, 'stock-layout')
	await openInventory(page)
	const long = 'あかるいみりんとたいへんながい名前のためのおりかえしかくにんようのしなもの'
	await addItem(page, { name: 'ヨーグルト', category: '生鮮食品', unit: 'パック' })
	await addItem(page, { name: '豆腐', category: '生鮮食品', unit: 'パック' })
	await addItem(page, { name: long, category: '調味料' })

	await page.getByRole('button', { name: 'ヨーグルトの詳細' }).click()
	await addLot(page, { quantity: '1', expiresOn: '2030-03-10' })
	await expect(lots(page)).toHaveCount(1)
	await page.getByRole('link', { name: '在庫一覧に戻る' }).click()
	await page.getByRole('button', { name: '豆腐の詳細' }).click()
	await addLot(page, { quantity: '1', expiresOn: '2030-02-01' })
	await expect(lots(page)).toHaveCount(1)
	await page.getByRole('link', { name: '在庫一覧に戻る' }).click()
	await page.getByRole('button', { name: `${long}を増やす` }).click()
	await expect(row(page, long)).toContainText('1個')

	await page.getByLabel('並び順').selectOption('expiry')
	await expect(page.locator('ul.items .item-name')).toHaveText(['豆腐', 'ヨーグルト', long])

	for (const button of await page.locator('ul.items .sb').all()) {
		const box = await button.boundingBox()
		expect(box?.width).toBeGreaterThanOrEqual(44)
		expect(box?.height).toBeGreaterThanOrEqual(44)
	}
	for (const right of await page.locator('ul.items li .sb').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right))) {
		expect(right).toBeLessThanOrEqual(390)
	}
	expect((await row(page, long).boundingBox())?.height).toBeGreaterThan(58)
	await expectNoOverflow(page)

	await row(page, long).getByRole('button', { name: `${long}の詳細` }).click()
	await expect(page.getByRole('heading', { name: long })).toBeVisible()
	await expectNoOverflow(page)
	for (const control of [page.getByRole('link', { name: '在庫一覧に戻る' }), page.getByRole('button', { name: `${long}を増やす` })]) {
		const box = await control.boundingBox()
		expect(box?.height).toBeGreaterThanOrEqual(44)
		expect(box?.width).toBeGreaterThanOrEqual(44)
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)
	}
})

test('multi-select zeroes the chosen items in one request and leaves the others', async ({ page }) => {
	await startHousehold(page, 'stock-select')
	await openInventory(page)
	for (const name of ['牛乳', '卵', '醤油', 'パスタ']) {
		await addItem(page, { name, category: '生鮮食品' })
		await page.getByRole('button', { name: `${name}を増やす` }).click()
		await page.getByRole('button', { name: `${name}を増やす` }).click()
		await expect(row(page, name)).toContainText('2個')
	}

	await page.getByRole('button', { name: '選択', exact: true }).click()
	await expect(page.getByText('0件を選択中')).toBeVisible()
	await expect(page.getByRole('button', { name: '数を0にする' })).toBeDisabled()
	for (const name of ['牛乳', '卵', '醤油']) await page.getByRole('button', { name: `${name}を選択` }).click()
	await expect(page.getByText('3件を選択中')).toBeVisible()
	await expect(page.getByRole('button', { name: '牛乳を選択' })).toHaveAttribute('aria-pressed', 'true')
	await expect(page.getByRole('button', { name: 'パスタを選択' })).toHaveAttribute('aria-pressed', 'false')

	const requests: string[] = []
	page.on('request', (request) => {
		if (request.url().includes('/api/stock/consume')) requests.push(request.postData() ?? '')
	})
	await page.getByRole('button', { name: '数を0にする' }).click()
	await expect(page.getByText('選んだ3品目の数をすべて0にします。')).toBeVisible()
	await page.getByRole('button', { name: 'やめる' }).click()
	await expect(page.getByRole('button', { name: '数を0にする' })).toBeEnabled()
	expect(requests).toHaveLength(0)

	await page.getByRole('button', { name: '数を0にする' }).click()
	await page.getByRole('button', { name: '0にする' }).click()
	await expect(page.getByRole('button', { name: '選択', exact: true })).toBeVisible()

	for (const name of ['牛乳', '卵', '醤油']) await expect(row(page, name)).toContainText('0個')
	await expect(row(page, 'パスタ')).toContainText('2個')
	expect(requests).toHaveLength(1)
	expect(JSON.parse(requests[0] ?? '{}').lines).toHaveLength(3)
	await expectNoOverflow(page)
})

test('the zeroing confirmation closes when the filter hides every chosen item', async ({ page }) => {
	await startHousehold(page, 'stock-filter')
	await openInventory(page)
	await addItem(page, { name: '牛乳', category: '生鮮食品' })
	await addItem(page, { name: '卵', category: '生鮮食品' })
	await page.getByRole('button', { name: '選択', exact: true }).click()
	await page.getByRole('button', { name: '牛乳を選択' }).click()
	await page.getByRole('button', { name: '数を0にする' }).click()
	await expect(page.getByText('選んだ1品目の数をすべて0にします。')).toBeVisible()
	await page.getByLabel('品目を探す').fill('卵')
	await expect(page.locator('.confirm-text')).toHaveCount(0)
	await expect(page.getByRole('button', { name: '数を0にする' })).toBeDisabled()
})

test('minus and use-it-up are off while a lot is being fixed, so saving cannot undo them', async ({ page }) => {
	await startHousehold(page, 'stock-lotform')
	await openInventory(page)
	await addItem(page, { name: '牛乳', category: '生鮮食品' })
	await page.getByRole('button', { name: '牛乳の詳細' }).click()
	await addLot(page, { quantity: '3', expiresOn: '2030-01-05' })
	await expect(lots(page)).toHaveCount(1)
	await page.getByRole('button', { name: /を直す$/ }).click()
	await expect(page.getByRole('button', { name: '牛乳を減らす' })).toBeDisabled()
	await expect(page.getByRole('button', { name: '使い切った' })).toBeDisabled()
	await page.getByRole('button', { name: 'やめる' }).click()
	await expect(page.getByRole('button', { name: '牛乳を減らす' })).toBeEnabled()
})

test('a saved item shows at once even when the re-read is slow, and the same name is refused', async ({ page }) => {
	await startHousehold(page, 'stock-dup')
	await openInventory(page)
	await page.route('**/api/inventory', async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 1500))
		await route.continue()
	})
	await addItem(page, { name: '牛乳', category: '生鮮食品' })
	await expect(row(page, '牛乳')).toHaveCount(1, { timeout: 1000 })
	await page.getByRole('button', { name: '牛乳を増やす' }).click()
	await expect(row(page, '牛乳')).toContainText('1個', { timeout: 1000 })

	await page.getByRole('button', { name: '＋ 追加' }).click()
	await page.getByLabel('名前', { exact: true }).fill(' 牛乳 ')
	await page.getByRole('button', { name: '保存' }).click()
	await expect(page.getByRole('alert')).toContainText('「牛乳」はすでにあります')
	await page.getByRole('button', { name: 'やめる' }).click()
	await expect(row(page, '牛乳')).toHaveCount(1)
})

test('the expiry pill on a lot in the item detail keeps its size', async ({ page }) => {
	await startHousehold(page, 'stock-pill')
	await openInventory(page)
	await addItem(page, { name: '豆腐', category: '生鮮食品', unit: 'パック' })
	await page.getByRole('button', { name: '豆腐の詳細' }).click()
	await addLot(page, { quantity: '1', expiresOn: '2030-01-01' })
	const pill = lots(page).first().locator('.pill')
	await expect(pill).toBeVisible()
	const style = await pill.evaluate((el) => {
		const computed = getComputedStyle(el)
		return { fontSize: computed.fontSize, padding: computed.padding }
	})
	expect(style).toEqual({ fontSize: '12px', padding: '3px 8px' })
})

test('the ledger matches the lots after all the stock changes', async () => {
	test.skip(!!process.env.BASE_URL, 'check-ledger runs against the local D1 only')
	test.setTimeout(120_000)
	const output = execFileSync('npx', ['tsx', 'scripts/check-ledger.ts', '--local'], { encoding: 'utf8' })
	expect(output).toContain('ledger ok')
})
