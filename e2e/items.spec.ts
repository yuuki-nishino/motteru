import { type Page, expect, test } from '@playwright/test'
import { addItem, secret, startHousehold, tabs } from './helpers'

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

const names = (page: Page) => page.locator('ul.items .item-name')
const section = (page: Page, category: string) => page.getByRole('region', { name: category })

test('create items, search, group by category, sort by name, and keep the layout at 390px', async ({ page }) => {
	await startHousehold(page, 'items')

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

	const milk = page.locator('ul.items li', { hasText: '牛乳' })
	await expect(milk).toContainText('必需品')
	await expect(milk).toContainText('スーパーA')
	await expect(milk).toContainText('0本')

	await page.getByRole('searchbox', { name: '品目を探す' }).fill('醤')
	await expect(names(page)).toHaveText(['醤油'])
	await page.getByRole('searchbox', { name: '品目を探す' }).fill('')

	await expect(page.getByRole('region')).toHaveCount(2)
	await expect(section(page, '調味料').locator('.item-name')).toHaveCount(2)
	await expect(section(page, '調味料').getByText('2品目')).toBeVisible()

	await page.getByLabel('並び順').selectOption('name')
	const sorted = await section(page, '調味料').locator('.item-name').allTextContents()
	expect(sorted).toEqual([...sorted].sort((a, b) => a.localeCompare(b, 'ja')))
	expect(await names(page).first().textContent()).toBe('牛乳')

	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)
	const rows = page.locator('ul.items li')
	for (const box of await rows.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right))) {
		expect(box).toBeLessThanOrEqual(390)
	}
	const longRow = page.locator('ul.items li', { hasText: 'あかるい' })
	expect((await longRow.boundingBox())?.height).toBeGreaterThan(58)
	await expect(longRow.locator('.cnt')).toBeVisible()
	await expect(longRow.getByRole('button', { name: /を増やす$/ })).toBeInViewport()
})

test('clearing the minimum quantity removes the essential mark, archiving removes the item', async ({ page }) => {
	await startHousehold(page, 'items')
	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await addItem(page, { name: '卵', category: '生鮮食品', unit: 'パック', min: '1' })
	const row = page.locator('ul.items li', { hasText: '卵' })
	await expect(row).toContainText('必需品')

	await page.getByRole('button', { name: '卵の詳細' }).click()
	await page.getByRole('button', { name: '編集' }).click()
	await page.getByLabel(/^最低数/).fill('')
	await page.getByRole('button', { name: '保存' }).click()
	await expect(page.getByText('設定なし')).toBeVisible()
	await page.getByRole('link', { name: '在庫一覧に戻る' }).click()
	await expect(row).not.toContainText('必需品')

	await page.getByRole('button', { name: '卵の詳細' }).click()
	await page.getByRole('button', { name: '編集' }).click()
	await page.getByRole('button', { name: 'この品目を消す' }).click()
	await page.getByRole('button', { name: '消す', exact: true }).click()
	await expect(page.getByText('品目がありません')).toBeVisible()
})

test('deleting a category asks where its items go, and deleting a store unsets it', async ({ page }) => {
	await startHousehold(page, 'items')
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
	const row = section(page, '調味料').locator('ul.items li', { hasText: '洗剤' })
	await expect(row).toBeVisible()
	await expect(row).not.toContainText('ドラッグストアB')
})

test('opening the inventory right after deleting a category waits for the delete and shows the moved item', async ({ page }) => {
	await startHousehold(page, 'items')
	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await addItem(page, { name: '洗剤', category: '日用品', unit: '本' })

	await page.route('**/api/categories/**', async (route) => {
		if (route.request().method() !== 'DELETE') return route.fallback()
		await new Promise((resolve) => setTimeout(resolve, 800))
		await route.continue()
	})

	await tabs(page).getByRole('link', { name: '設定' }).click()
	await page.getByRole('button', { name: '日用品を編集' }).click()
	await page.getByLabel('品目の移し先').selectOption({ label: '調味料' })
	await page.getByRole('button', { name: '品目を移して削除' }).click()
	await tabs(page).getByRole('link', { name: '在庫' }).click()

	await expect(section(page, '調味料').locator('ul.items li', { hasText: '洗剤' })).toBeVisible()
})

test('category sections collapse, stay collapsed after a reload, open while searching, and bulk-select from the heading', async ({ page }) => {
	await startHousehold(page, 'items-sections')
	await tabs(page).getByRole('link', { name: '在庫' }).click()
	await addItem(page, { name: '牛乳', category: '生鮮食品' })
	await addItem(page, { name: '醤油', category: '調味料' })
	await addItem(page, { name: 'みりん', category: '調味料' })
	await expect(page.getByRole('region')).toHaveCount(2)

	const seasoning = section(page, '調味料')
	const toggle = seasoning.getByRole('button', { name: '調味料', exact: true })
	await expect(toggle).toHaveAttribute('aria-expanded', 'true')
	await toggle.click()
	await expect(toggle).toHaveAttribute('aria-expanded', 'false')
	await expect(names(page)).toHaveText(['牛乳'])

	await page.reload()
	await expect(toggle).toHaveAttribute('aria-expanded', 'false')
	await expect(names(page)).toHaveText(['牛乳'])

	const search = page.getByRole('searchbox', { name: '品目を探す' })
	await search.fill('醤')
	await expect(page.getByRole('region')).toHaveCount(1)
	await expect(toggle).toHaveAttribute('aria-expanded', 'true')
	await expect(names(page)).toHaveText(['醤油'])
	await search.fill('')
	await expect(toggle).toHaveAttribute('aria-expanded', 'false')

	await page.getByRole('button', { name: '選択', exact: true }).click()
	await seasoning.getByRole('button', { name: '調味料をすべて選択' }).click()
	await expect(page.getByText('2件を選択中')).toBeVisible()
	await expect(names(page)).toHaveText(['牛乳'])
	await seasoning.getByRole('button', { name: '調味料の選択を外す' }).click()
	await expect(page.getByText('0件を選択中')).toBeVisible()
	await page.locator('.bar').getByRole('button', { name: 'すべて選択', exact: true }).click()
	await expect(page.getByText('3件を選択中')).toBeVisible()
	await expect(seasoning.getByRole('button', { name: '調味料の選択を外す' })).toBeVisible()

	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)
	for (const heading of await page.locator('.sec h2').all()) {
		expect((await heading.boundingBox())?.height).toBeLessThanOrEqual(48)
	}
})
