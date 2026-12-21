import { beforeEach, describe, expect, it } from 'vitest'
import wranglerConfig from '../wrangler.jsonc?raw'
import { labRoutes, routes } from '../src/server/routes'
import { transcribeCostMicroYen } from '../src/server/ai/model'
import { checkDenial, householdRoutes } from './denial'
import { countRows, fakeTranscriber, harness, resetDb, testEnv } from './helpers'

beforeEach(resetDb)

const staging = { LAB_VOICE: '1' }
const sound = () => new Uint8Array(2000).fill(7)

async function signedIn(h: ReturnType<typeof harness>) {
	const cookie = await h.loginAs({ sub: 'lab-a', email: null, name: 'A' })
	await h.createHouseholdAs(cookie, 'lab-house')
	return cookie
}

const send = (h: ReturnType<typeof harness>, cookie: string, path: string, init: RequestInit) => h.request(path, h.as(cookie, init))

const result = (overrides: Record<string, unknown> = {}) => ({
	id: crypto.randomUUID(),
	sentenceId: 's01',
	method: 'browser',
	mode: 'concurrent',
	attempt: 1,
	transcript: '牛乳を買った',
	latencyMs: 420,
	audioSeconds: 3.2,
	error: null,
	...overrides,
})

describe('the voice lab is staging only', () => {
	it('answers 404 for every lab route when LAB_VOICE is not set (production)', async () => {
		const h = harness()
		const cookie = await signedIn(h)
		expect((await send(h, cookie, '/api/lab/voice', {})).status).toBe(404)
		expect((await send(h, cookie, '/api/lab/transcribe?seconds=1', { method: 'POST', headers: { 'content-type': 'audio/mp4' }, body: sound() })).status).toBe(404)
		expect(
			(await send(h, cookie, '/api/lab/voice-results', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ results: [result()] }) })).status,
		).toBe(404)
		expect(await countRows('lab_voice_result')).toBe(0)
	})

	it('is 404 even with the test login secret set, because only LAB_VOICE opens it', async () => {
		const h = harness({ env: { E2E_LOGIN_SECRET: 'secret', LAB_VOICE: '0' } })
		const cookie = await signedIn(h)
		expect((await send(h, cookie, '/api/lab/voice', {})).status).toBe(404)
	})

	it('sets LAB_VOICE only under env.staging in wrangler.jsonc', () => {
		const config = JSON.parse(wranglerConfig) as { vars?: Record<string, string>; env?: Record<string, { vars?: Record<string, string> }> }
		expect(config.vars?.LAB_VOICE).toBeUndefined()
		expect(config.env?.staging?.vars?.LAB_VOICE).toBe('1')
		const others = Object.entries(config.env ?? {}).filter(([name]) => name !== 'staging')
		for (const [, env] of others) expect(env.vars?.LAB_VOICE).toBeUndefined()
	})
})

describe('lab routes denial (generated from the lab route table)', () => {
	for (const route of householdRoutes(labRoutes)) {
		it(`${route.method} ${route.path} denies anonymous, household-less and other-household callers`, async () => {
			expect(await checkDenial(route, harness({ env: staging, table: [...routes, ...labRoutes] }))).toBeNull()
		})
	}
})

describe('POST /api/lab/transcribe', () => {
	it('forwards the audio, records one transcribe usage row priced by seconds, and returns text and ms', async () => {
		const transcribe = fakeTranscriber('卵を使い切った')
		const h = harness({ env: staging, transcribe })
		const cookie = await signedIn(h)
		const res = await send(h, cookie, '/api/lab/transcribe?seconds=6', { method: 'POST', headers: { 'content-type': 'audio/webm;codecs=opus' }, body: sound() })
		expect(res.status).toBe(200)
		expect(await res.json()).toEqual({ text: '卵を使い切った', ms: 321 })
		expect(transcribe.calls).toEqual([{ contentType: 'audio/webm;codecs=opus', seconds: 6, size: 2000 }])
		const usage = await testEnv().DB.prepare('SELECT kind, model, input_tokens, output_tokens, cost_micro_yen FROM ai_usage').all()
		expect(usage.results).toEqual([{ kind: 'transcribe', model: 'gpt-transcribe', input_tokens: 120, output_tokens: 10, cost_micro_yen: transcribeCostMicroYen(6) }])
	})

	it('prices one minute at 0.0045 USD', () => {
		expect(transcribeCostMicroYen(60)).toBe(Math.round(155 * 0.0045 * 1_000_000))
	})

	it('rejects audio over 1 MB, an empty body, a non-audio type and bad seconds', async () => {
		const transcribe = fakeTranscriber()
		const h = harness({ env: staging, transcribe })
		const cookie = await signedIn(h)
		const post = (query: string, type: string, body: BodyInit) => send(h, cookie, `/api/lab/transcribe${query}`, { method: 'POST', headers: { 'content-type': type }, body })
		expect((await post('?seconds=5', 'audio/mp4', new Uint8Array(1_000_001))).status).toBe(413)
		expect((await post('?seconds=5', 'audio/mp4', new Uint8Array(0))).status).toBe(400)
		expect((await post('?seconds=5', 'text/plain', sound())).status).toBe(400)
		expect((await post('?seconds=999', 'audio/mp4', sound())).status).toBe(400)
		expect((await post('', 'audio/mp4', sound())).status).toBe(400)
		expect(transcribe.calls).toHaveLength(0)
		expect(await countRows('ai_usage')).toBe(0)
	})

	it('answers 502 and records no usage when the model call fails', async () => {
		const h = harness({
			env: staging,
			transcribe: async () => {
				throw new Error('down')
			},
		})
		const cookie = await signedIn(h)
		const res = await send(h, cookie, '/api/lab/transcribe?seconds=2', { method: 'POST', headers: { 'content-type': 'audio/mp4' }, body: sound() })
		expect(res.status).toBe(502)
		expect(await countRows('ai_usage')).toBe(0)
	})
})

describe('POST /api/lab/voice-results', () => {
	const post = (h: ReturnType<typeof harness>, cookie: string, body: unknown) =>
		send(h, cookie, '/api/lab/voice-results', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'iPhone-test' }, body: JSON.stringify(body) })

	it('stores one row per method with the household and user agent, and ignores a resent id', async () => {
		const h = harness({ env: staging })
		const cookie = await signedIn(h)
		const browser = result()
		const ai = result({ method: 'ai', transcript: '牛乳を買った。', latencyMs: 1500 })
		expect(await (await post(h, cookie, { results: [browser, ai] })).json()).toEqual({ stored: 2 })
		expect(await (await post(h, cookie, { results: [browser, ai] })).json()).toEqual({ stored: 0 })
		const rows = await testEnv().DB.prepare('SELECT method, mode, transcript, latency_ms, user_agent, household_id FROM lab_voice_result ORDER BY method').all()
		expect(rows.results.map((r) => [r.method, r.mode, r.transcript, r.latency_ms, r.user_agent])).toEqual([
			['ai', 'concurrent', '牛乳を買った。', 1500, 'iPhone-test'],
			['browser', 'concurrent', '牛乳を買った', 420, 'iPhone-test'],
		])
		expect(new Set(rows.results.map((r) => r.household_id)).size).toBe(1)
	})

	it('rejects a bad method, a missing field and an empty list', async () => {
		const h = harness({ env: staging })
		const cookie = await signedIn(h)
		expect((await post(h, cookie, { results: [result({ method: 'whisper' })] })).status).toBe(400)
		expect((await post(h, cookie, { results: [{ ...result(), transcript: undefined }] })).status).toBe(400)
		expect((await post(h, cookie, { results: [] })).status).toBe(400)
		expect(await countRows('lab_voice_result')).toBe(0)
	})
})
