import { type Locator, type Page, expect, test } from '@playwright/test'
import { secret, startHousehold } from './helpers'

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

// ブラウザの音声認識の偽物。window.__speech で、聞こえた文字や、エラー、終わりを好きな順に出す。
const FAKE_SPEECH = () => {
	type Handlers = {
		onstart: (() => void) | null
		onresult: ((e: unknown) => void) | null
		onerror: ((e: { error: string }) => void) | null
		onend: (() => void) | null
	}
	let current: Handlers | null = null
	const control = {
		starts: 0,
		stops: 0,
		aborts: 0,
		lang: '',
		interimResults: false,
		continuous: true,
		begin: () => current?.onstart?.(),
		say: (text: string, isFinal: boolean) => current?.onresult?.({ results: [{ isFinal, 0: { transcript: text } }] }),
		fail: (error: string) => current?.onerror?.({ error }),
		finish: () => current?.onend?.(),
	}
	class FakeSpeechRecognition implements Handlers {
		lang = ''
		continuous = true
		interimResults = false
		maxAlternatives = 1
		onstart: (() => void) | null = null
		onresult: ((e: unknown) => void) | null = null
		onerror: ((e: { error: string }) => void) | null = null
		onend: (() => void) | null = null
		start() {
			control.starts++
			control.lang = this.lang
			control.interimResults = this.interimResults
			control.continuous = this.continuous
			current = this
		}
		stop() {
			control.stops++
		}
		abort() {
			control.aborts++
		}
	}
	const w = window as unknown as Record<string, unknown>
	w.SpeechRecognition = FakeSpeechRecognition
	w.webkitSpeechRecognition = FakeSpeechRecognition
	w.__speech = control
}

// 偽の認識（window.__speech）の関数を呼ぶか、数を読む。
const speech = (page: Page, key: string, ...args: unknown[]) =>
	page.evaluate(
		([k, a]) => {
			const control = (window as unknown as { __speech: Record<string, unknown> }).__speech
			const value = control[k as string]
			return typeof value === 'function' ? (value as (...x: unknown[]) => unknown).apply(control, a as unknown[]) : value
		},
		[key, args] as const,
	)

// PR10_SHOTS にフォルダを渡したときだけ、画面の写真を撮る。
const shot = async (sheet: Locator, name: string) => {
	if (process.env.PR10_SHOTS) await sheet.screenshot({ path: `${process.env.PR10_SHOTS}/${name}.png` })
}

async function openSheet(page: Page) {
	await page.goto('/')
	await page.locator('button.ask').click()
	return page.getByRole('dialog', { name: 'AIで更新' })
}

test('speaking fills the field with the final text, never submits, and the typed result can be sent', async ({ page }) => {
	await page.addInitScript(FAKE_SPEECH)
	await startHousehold(page, 'voice')
	const inventory = await (await page.request.get('/api/inventory')).json()
	const category = inventory.categories[0] as { id: string; name: string }
	const created = await page.request.post('/api/items', { data: { name: '卵', unit: 'パック', categoryId: category.id, usualStoreId: null, minQuantity: null } })
	expect(created.ok()).toBe(true)
	const eggs = (await created.json()) as { id: string }
	const stocked = await page.request.post('/api/stock/restock', { data: { requestId: crypto.randomUUID(), itemId: eggs.id, quantity: 1, expiresOn: null } })
	expect(stocked.ok()).toBe(true)

	let proposalRequests = 0
	const reply = { operations: [{ kind: 'consume', item: { kind: 'existing', itemId: eggs.id }, amount: { all: true } }] }
	await page.route('**/api/proposals/text', (route) => {
		proposalRequests++
		return route.continue({
			headers: {
				...route.request().headers(),
				'x-e2e-login-secret': secret ?? '',
				'x-e2e-ai-reply': Buffer.from(JSON.stringify(reply), 'utf8').toString('base64'),
			},
		})
	})

	const sheet = await openSheet(page)
	const field = sheet.getByRole('textbox', { name: '入力' })
	const mic = sheet.getByRole('button', { name: '音声で入力' })
	const submit = sheet.getByRole('button', { name: 'AIに伝える' })
	await expect(mic).toBeVisible()
	await shot(sheet, 'idle')

	await mic.click()
	await expect(sheet.getByText('マイクを準備しています')).toBeVisible()
	expect(await speech(page, 'lang')).toBe('ja-JP')
	expect(await speech(page, 'interimResults')).toBe(true)
	await speech(page, 'begin')
	await speech(page, 'say', '卵使い', false)
	await expect(sheet.getByText('聞いています')).toBeVisible()
	await expect(sheet.locator('.interim')).toHaveText('卵使い')
	await expect(field).toHaveValue('')
	await expect(submit).toBeDisabled()
	await expect(sheet.getByRole('button', { name: '音声入力を止める' })).toBeVisible()
	await speech(page, 'say', '卵使い切った', false)
	await shot(sheet, 'listening')

	await sheet.getByRole('button', { name: '音声入力を止める' }).click()
	expect(await speech(page, 'stops')).toBe(1)
	await speech(page, 'say', '卵使い切った', true)
	await speech(page, 'finish')

	await expect(field).toHaveValue('卵使い切った')
	await expect(mic).toBeVisible()
	await expect(sheet.locator('.interim')).toBeHidden()
	await expect(submit).toBeEnabled()
	expect(proposalRequests).toBe(0)
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
	expect(overflow).toBeLessThanOrEqual(0)

	await field.fill('牛乳2本と卵を買った。醤油を使い切った。'.repeat(6))
	await field.evaluate((el) => { el.scrollTop = el.scrollHeight })
	await shot(sheet, 'long')

	// 直してから、自分で押す。
	await field.fill('卵使い切った。')
	await submit.click()
	const confirm = page.getByRole('dialog', { name: 'AI の案の確認' })
	await expect(confirm.getByRole('region', { name: '消費' })).toContainText('使い切り（1パック → 0パック）')
	expect(proposalRequests).toBe(1)
})

test('a second utterance is added after the first, and closing the sheet stops listening without adding text', async ({ page }) => {
	await page.addInitScript(FAKE_SPEECH)
	await startHousehold(page, 'voice-append')
	const sheet = await openSheet(page)
	const field = sheet.getByRole('textbox', { name: '入力' })

	await sheet.getByRole('button', { name: '音声で入力' }).click()
	await speech(page, 'begin')
	await speech(page, 'say', '牛乳を買った', true)
	await speech(page, 'finish')
	await expect(field).toHaveValue('牛乳を買った')

	await sheet.getByRole('button', { name: '音声で入力' }).click()
	await speech(page, 'begin')
	await speech(page, 'say', '卵使い切った', true)
	await speech(page, 'finish')
	await expect(field).toHaveValue('牛乳を買った。卵使い切った')

	await sheet.getByRole('button', { name: '音声で入力' }).click()
	await speech(page, 'begin')
	await speech(page, 'say', 'とちゅう', false)
	await expect(sheet.locator('.interim')).toHaveText('とちゅう')
	await sheet.getByRole('button', { name: '閉じる' }).click()
	await expect(sheet).toBeHidden()
	// 終わった2回は終わるたびに、閉じた1回は閉じたときに、abort される。
	expect(await speech(page, 'aborts')).toBe(3)
})

test('there is no mic button when the browser has no speech recognition', async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as unknown as Record<string, unknown>
		delete w.SpeechRecognition
		delete w.webkitSpeechRecognition
	})
	await startHousehold(page, 'voice-none')
	const sheet = await openSheet(page)
	await expect(sheet.getByRole('button', { name: 'AIに伝える' })).toBeVisible()
	await expect(sheet.getByRole('button', { name: '音声で入力' })).toHaveCount(0)
	await expect(sheet.getByRole('button', { name: '音声入力を止める' })).toHaveCount(0)
})

test('a denied microphone shows how to allow it, and iOS dictation being off shows how to turn it on', async ({ page }) => {
	await page.addInitScript(FAKE_SPEECH)
	await startHousehold(page, 'voice-error')
	const sheet = await openSheet(page)
	const mic = sheet.getByRole('button', { name: '音声で入力' })

	await mic.click()
	await speech(page, 'fail', 'not-allowed')
	await speech(page, 'finish')
	await expect(sheet.getByRole('alert')).toContainText('許可されていません')
	await expect(sheet.getByRole('alert')).toContainText('Web サイトの設定')
	await expect(sheet.getByRole('textbox', { name: '入力' })).toHaveValue('')
	await shot(sheet, 'error-denied')

	await mic.click()
	await speech(page, 'fail', 'service-not-allowed')
	await speech(page, 'finish')
	await expect(sheet.getByRole('alert')).toContainText('設定 → 一般 → キーボード')
	await expect(sheet.getByRole('alert')).toContainText('『音声入力』をオン')
	await shot(sheet, 'error-dictation')

	await mic.click()
	await speech(page, 'fail', 'no-speech')
	await speech(page, 'finish')
	await expect(sheet.getByRole('alert')).toContainText('声が聞こえませんでした')
})
