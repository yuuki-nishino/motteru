import { type Page, expect } from '@playwright/test'

export const secret = process.env.E2E_LOGIN_SECRET ?? (process.env.BASE_URL ? undefined : 'local-e2e-secret')

export const tabs = (page: Page) => page.getByRole('navigation', { name: 'メイン' })

export async function startHousehold(page: Page, label: string, householdName = '品目の家') {
	const login = await page.request.post('/api/test/login', {
		headers: { 'x-e2e-login-secret': secret ?? '' },
		data: { subject: `${label}-${crypto.randomUUID()}` },
	})
	expect(login.ok()).toBe(true)
	await page.goto('/')
	await page.getByLabel('世帯の名前').fill(householdName)
	await page.getByRole('button', { name: '世帯を作る' }).click()
	await expect(page.getByRole('heading', { name: householdName })).toBeVisible()
}

export async function addItem(
	page: Page,
	fields: { name: string; category: string; unit?: string; min?: string; store?: string },
) {
	await page.getByRole('button', { name: '＋ 追加' }).click()
	await page.getByLabel('名前', { exact: true }).fill(fields.name)
	if (fields.unit) await page.getByLabel('単位').fill(fields.unit)
	await page.getByLabel('カテゴリ').selectOption({ label: fields.category })
	if (fields.min) await page.getByLabel(/^最低数/).fill(fields.min)
	if (fields.store) await page.getByLabel('普段買う店').selectOption({ label: fields.store })
	await page.getByRole('button', { name: '保存' }).click()
	await expect(page.getByRole('button', { name: `${fields.name}の詳細` })).toBeVisible()
}
