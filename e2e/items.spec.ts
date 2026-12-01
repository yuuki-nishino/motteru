import { type Page, expect, test } from '@playwright/test'

const secret = process.env.E2E_LOGIN_SECRET ?? (process.env.BASE_URL ? undefined : 'local-e2e-secret')

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

const tabs = (page: Page) => page.getByRole('navigation', { name: 'メイン' })

async function startHousehold(page: Page) {
	const login = await page.request.post('/api/test/login', {
		headers: { 'x-e2e-login-secret': secret ?? '' },
		data: { subject: `items-${crypto.randomUUID()}` },
	})
	expect(login.ok()).toBe(true)
	await page.goto('/')
	await page.getByLabel('世帯の名前').fill('品目の家')
	await page.getByRole('button', { name: '世帯を作る' }).click()
	await expect(page.getByRole('heading', { name: '品目の家' })).toBeVisible()
}

async function addItem(page: Page, fields: { name: string; category: string; unit?: string; min?: string; store?: string }) {
	await page.getByRole('button', { name: '＋ 追加' }).click()
	await page.getByLabel('名前', { exact: true }).fill(fields.name)
	if (fields.unit) await page.getByLabel('単位').fill(fields.unit)
	await page.getByLabel('カテゴリ').selectOption({ label: fields.category })
	if (fields.min) await page.getByLabel(/^最低数/).fill(fields.min)
	if (fields.store) await page.getByLabel('普段買う店').selectOption({ label: fields.store })
	await page.getByRole('button', { name: '保存' }).click()
	await expect(page.getByRole('button', { name: `${fields.name}を編集` })).toBeVisible()
}

const names = (page: Page) => page.locator('ul.items .item-name')

test('create items, search, filter by category, sort by name, and keep the layout at 390px', async ({ page }) => {
	await startHousehold(page)

	await tabs(page).getByRole('link', { name: '設定' }).click()
	await page.getByRole('button', { name: '＋ 店を追加' }).click()
	await page.getByLabel('店の名前').fill('スーパーA')
	await page.getByRole('button', { name: '追加', exact: true }).click()
	await expect(page.getByText('スーパーA', { exact: true })).toBeVisible()

	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await expect(page.getByText('品目がありません')).toBeVisible()
	await addItem(page, { name: '牛乳', category: '生鮮食品', unit: '本', min: '2', store: 'スーパーA' })
	await addItem(page, { name: '醤油', category: '調味料', unit: '本' })
	await addItem(page, { name: 'あかるいみりんとたいへんながい名前のためのおりかえしかくにんようのしなもの', category: '調味料' })
	await expect(names(page)).toHaveCount(3)

	await expect(page.getByRole('button', { name: '牛乳を編集' })).toContainText('必需品')
	await expect(page.getByRole('button', { name: '牛乳を編集' })).toContainText('スーパーA')
	await expect(page.getByRole('button', { name: '牛乳を編集' })).toContainText('0本')

	await page.getByRole('searchbox', { name: '品目を探す' }).fill('醤')
	await expect(names(page)).toHaveText(['醤油'])
	await page.getByRole('searchbox', { name: '品目を探す' }).fill('')

	await page.getByRole('button', { name: '調味料' }).click()
	await expect(names(page)).toHaveCount(2)
	await expect(page.getByText('2品目')).toBeVisible()

	await page.getByRole('button', { name: 'すべて' }).click()
	await page.getByLabel('並び順').selectOption('name')
	const sorted = await names(page).allTextContents()
	expect(sorted).toEqual([...sorted].sort((a, b) => a.localeCompare(b, 'ja')))
	await page.getByLabel('並び順').selectOption('category')
	expect(await names(page).first().textContent()).toBe('牛乳')

	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)
	const rows = page.locator('ul.items .itemrow')
	for (const box of await rows.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right))) {
		expect(box).toBeLessThanOrEqual(390)
	}
	const longRow = page.getByRole('button', { name: /^あかるい.*を編集$/ })
	expect((await longRow.boundingBox())?.height).toBeGreaterThan(58)
	await expect(longRow.locator('.cnt')).toBeVisible()
})

test('clearing the minimum quantity removes the essential mark, archiving removes the item', async ({ page }) => {
	await startHousehold(page)
	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await addItem(page, { name: '卵', category: '生鮮食品', unit: 'パック', min: '1' })
	const row = page.getByRole('button', { name: '卵を編集' })
	await expect(row).toContainText('必需品')

	await row.click()
	await page.getByLabel(/^最低数/).fill('')
	await page.getByRole('button', { name: '保存' }).click()
	await expect(row).not.toContainText('必需品')

	await row.click()
	await page.getByRole('button', { name: 'この品目を消す' }).click()
	await page.getByRole('button', { name: '消す', exact: true }).click()
	await expect(page.getByText('品目がありません')).toBeVisible()
})

test('deleting a category asks where its items go, and deleting a store unsets it', async ({ page }) => {
	await startHousehold(page)
	await tabs(page).getByRole('link', { name: '設定' }).click()
	await page.getByRole('button', { name: '＋ 店を追加' }).click()
	await page.getByLabel('店の名前').fill('ドラッグストアB')
	await page.getByRole('button', { name: '追加', exact: true }).click()
	await expect(page.getByText('ドラッグストアB', { exact: true })).toBeVisible()

	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await addItem(page, { name: '洗剤', category: '日用品', unit: '本', store: 'ドラッグストアB' })

	await tabs(page).getByRole('link', { name: '設定' }).click()
	await page.getByRole('button', { name: 'ドラッグストアBを編集' }).click()
	await page.getByRole('button', { name: '店を削除' }).click()
	await expect(page.getByText('ドラッグストアB', { exact: true })).toHaveCount(0)

	await page.getByRole('button', { name: '日用品を編集' }).click()
	await page.getByLabel('品目の移し先').selectOption({ label: '調味料' })
	await page.getByRole('button', { name: '品目を移して削除' }).click()
	await expect(page.getByText('日用品', { exact: true })).toHaveCount(0)

	await tabs(page).getByRole('link', { name: '在庫' }).click()
	const row = page.getByRole('button', { name: '洗剤を編集' })
	await expect(row).toContainText('調味料')
	await expect(row).not.toContainText('ドラッグストアB')
})
