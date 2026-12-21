import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Page, expect, test } from '@playwright/test'
import { secret, startHousehold } from './helpers'

test.skip(!secret, 'E2E_LOGIN_SECRET is not set for this environment')

const wav = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 's01-kyoko.wav')

// Chromium が持たない SpeechRecognition を差し替える。停止すると、少し待って結果を返す。
const FAKE_RECOGNITION = (behavior: 'works' | 'audio-capture') => `
(() => {
	class FakeRecognition {
		start() { this.startedAt = performance.now() }
		stop() {
			setTimeout(() => {
				if (${JSON.stringify(behavior)} === 'audio-capture') {
					this.onerror?.({ error: 'audio-capture' })
				} else {
					this.onspeechend?.()
					this.onresult?.({ results: [{ isFinal: true, 0: { transcript: '牛乳を二本買ってきた' } }] })
				}
				this.onend?.()
			}, 150)
		}
		abort() {}
	}
	window.SpeechRecognition = FakeRecognition
	window.webkitSpeechRecognition = FakeRecognition
})()`

test.use({
	launchOptions: {
		args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
	},
	permissions: ['microphone'],
})

async function openLab(page: Page, behavior: 'works' | 'audio-capture') {
	await page.addInitScript(FAKE_RECOGNITION(behavior))
	await startHousehold(page, 'voice-lab')
	const status = await page.request.get('/api/lab/voice')
	test.skip(status.status() === 404, 'the voice lab only exists on staging')
	await page.goto('/lab/voice')
	await expect(page.getByText('1 / 20')).toBeVisible()
}

test('one tap captures both the browser result and the AI transcript, and both are saved', async ({ page }) => {
	await openLab(page, 'works')
	const saved = page.waitForResponse((r) => r.url().endsWith('/api/lab/voice-results') && r.ok())
	await page.getByRole('button', { name: '開始' }).click()
	await page.waitForTimeout(2500)
	await page.getByRole('button', { name: '停止' }).click()
	await expect(page.getByTestId('browser-text')).toHaveText('牛乳を二本買ってきた')
	await expect(page.getByTestId('ai-text')).toContainText('牛乳', { timeout: 20_000 })
	await saved
	await expect.poll(() => page.evaluate(() => localStorage.getItem('voicelab.pending'))).toBe('[]')
	await page.getByRole('button', { name: '次へ' }).click()
	await expect(page.getByText('2 / 20')).toBeVisible()
	await page.reload()
	await expect(page.getByText('2 / 20')).toBeVisible()
})

test('when the browser recognition fails while recording, it falls back to reading twice', async ({ page }) => {
	await openLab(page, 'audio-capture')
	await page.getByRole('button', { name: '開始' }).click()
	await page.waitForTimeout(2500)
	await page.getByRole('button', { name: '停止' }).click()
	await expect(page.getByRole('status')).toContainText('2回読む', { timeout: 20_000 })
	await expect(page.getByRole('button', { name: '次へ' })).toHaveCount(0)
	await page.getByRole('button', { name: 'やり直す' }).click()
	await expect(page.getByLabel('2回読む')).toBeChecked()
	await expect(page.getByText('1回目：ブラウザの認識に読み上げます。')).toBeVisible()
})

test('shows a Japanese message when the microphone is denied', async ({ page }) => {
	await page.addInitScript(`navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'))`)
	await openLab(page, 'works')
	await page.getByRole('button', { name: '開始' }).click()
	await expect(page.getByRole('alert')).toContainText('マイクの許可が必要です')
})
