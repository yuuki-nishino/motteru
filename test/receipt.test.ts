import { beforeEach, describe, expect, it, vi } from 'vitest'
import wranglerConfig from '../wrangler.jsonc?raw'
import { bytesToBase64 } from '../src/server/ai/base64'
import { costMicroYen } from '../src/server/ai/model'
import { proposalResponseSchema, MAX_RECEIPT_BYTES, receiptProposalResponseSchema } from '../src/shared/proposalApi'
import { BOUGHT_VISIBLE_HOURS } from '../src/shared/stock'
import { countRows, fakeAi, harness, resetDb, testEnv } from './helpers'
import { member } from './member'

beforeEach(resetDb)
beforeEach(() => vi.restoreAllMocks())

const NOW = new Date('2026-12-22T03:00:00Z')
const HOUR_MS = 60 * 60 * 1000

// 先頭だけ JPEG の印で、残りは判別しやすい擬似乱数。
function jpeg(size: number, seed = 7): Uint8Array {
	const bytes = new Uint8Array(size)
	let state = seed
	for (let i = 0; i < size; i += 1) {
		state = (state * 1103515245 + 12345) & 0x7fffffff
		bytes[i] = (state >> 16) & 0xff
	}
	bytes.set([0xff, 0xd8, 0xff, 0xe0])
	return bytes
}

const JPEG_TYPE = { 'content-type': 'image/jpeg' }

async function setup(reply: (ids: Record<string, string>) => string = () => '{"lines":[]}', options: { now?: () => Date } = {}) {
	const ids: Record<string, string> = {}
	const ai = fakeAi(() => reply(ids))
	const h = harness({ ai, now: options.now ?? (() => NOW) })
	const m = await member(h, 'alice')
	const items = {
		milk: await m.item({ name: '牛乳', unit: '本' }),
		egg: await m.item({ name: '卵', unit: 'パック' }),
		tofu: await m.item({ name: '豆腐' }),
	}
	for (const [key, value] of Object.entries(items)) ids[key] = value.id
	const post = (body: BodyInit | null, headers: Record<string, string> = JPEG_TYPE) =>
		h.request('/api/proposals/receipt', h.as(m.cookie, { method: 'POST', headers, body }))
	const receipt = (bytes: Uint8Array = jpeg(2000)) => post(bytes)
	return { h, m, ai, items, ids, post, receipt }
}

const usageRows = async () =>
	(await testEnv().DB.prepare('SELECT kind, model, input_tokens AS inputTokens, output_tokens AS outputTokens, cost_micro_yen AS cost FROM ai_usage').all<{
		kind: string
		model: string
		inputTokens: number
		outputTokens: number
		cost: number
	}>()).results

const receiptReply = (ids: Record<string, string>) =>
	JSON.stringify({
		purchasedOn: '2026-12-20',
		lines: [
			{ receiptName: 'ギュウニュウ', item: { kind: 'existing', itemId: ids.milk }, quantity: 2, expiresOn: '2026-12-27' },
			{ receiptName: 'ランタマゴ', item: { kind: 'existing', itemId: ids.egg }, quantity: 1, expiresOn: null },
			{ receiptName: 'ギュウニュウ', item: { kind: 'existing', itemId: ids.milk }, quantity: 1, expiresOn: null },
			{ receiptName: 'サラダ', item: { kind: 'new', name: 'サラダ', categoryName: '野菜' }, quantity: 1, expiresOn: '2026-12-23' },
		],
	})

describe('POST /api/proposals/receipt', () => {
	it('turns the receipt lines into restocks in receipt order without merging, with the printed date', async () => {
		const { receipt, ai, items } = await setup(receiptReply)
		const bytes = jpeg(2000)
		const res = await receipt(bytes)
		expect(res.status).toBe(200)
		const body = receiptProposalResponseSchema.parse(await res.json())
		expect(body.purchasedOn).toBe('2026-12-20')
		expect(body.operations).toEqual([
			{ kind: 'restock', item: { kind: 'existing', itemId: items.milk.id }, quantity: 2, expiresOn: '2026-12-27' },
			{ kind: 'restock', item: { kind: 'existing', itemId: items.egg.id }, quantity: 1, expiresOn: null },
			{ kind: 'restock', item: { kind: 'existing', itemId: items.milk.id }, quantity: 1, expiresOn: null },
			{ kind: 'restock', item: { kind: 'new', name: 'サラダ', categoryName: '野菜' }, quantity: 1, expiresOn: '2026-12-23' },
		])
		expect(body.items.map((i) => i.name).sort()).toEqual(['卵', '牛乳'])
		expect(ai.calls).toHaveLength(1)
		expect(ai.calls[0]?.image).toEqual({ base64: Buffer.from(bytes).toString('base64'), mime: 'image/jpeg' })
		expect(ai.calls[0]?.system).toContain('今日は 2026-12-22 です')
		expect(ai.calls[0]?.system).toContain(`${items.milk.id} | 牛乳 | `)
	})

	it('encodes an image of the size limit exactly as a plain base64 encoder does', async () => {
		const { receipt, ai } = await setup()
		const bytes = jpeg(MAX_RECEIPT_BYTES, 3)
		expect((await receipt(bytes)).status).toBe(200)
		expect(ai.calls[0]?.image?.base64).toBe(Buffer.from(bytes).toString('base64'))
		expect(bytesToBase64(new Uint8Array())).toBe('')
	})

	it('records one receipt ai_usage row with the cost at the current rates, and changes neither stock nor list', async () => {
		const { receipt } = await setup(receiptReply)
		const before = [await countRows('lot'), await countRows('stock_event'), await countRows('shopping_list_entry')]
		await receipt()
		expect(await usageRows()).toEqual([{ kind: 'receipt', model: 'gpt-6-luna', inputTokens: 1000, outputTokens: 100, cost: costMicroYen(1000, 100) }])
		expect([await countRows('lot'), await countRows('stock_event'), await countRows('shopping_list_entry')]).toEqual(before)
	})

	it('answers purchasedOn null when the printed date is after today in Tokyo, and keeps today and past dates', async () => {
		const date = { value: '2026-12-23' }
		const { receipt } = await setup((ids) => JSON.stringify({ purchasedOn: date.value, lines: [{ receiptName: 'x', item: { kind: 'existing', itemId: ids.milk }, quantity: 1, expiresOn: null }] }))
		expect(receiptProposalResponseSchema.parse(await (await receipt()).json()).purchasedOn).toBeNull()
		date.value = '2026-12-22'
		expect(receiptProposalResponseSchema.parse(await (await receipt()).json()).purchasedOn).toBe('2026-12-22')
	})

	it('reads a reply without purchasedOn or expiresOn as nulls', async () => {
		const { receipt } = await setup((ids) => JSON.stringify({ lines: [{ receiptName: 'x', item: { kind: 'existing', itemId: ids.milk }, quantity: 1 }] }))
		const body = receiptProposalResponseSchema.parse(await (await receipt()).json())
		expect(body.purchasedOn).toBeNull()
		expect(body.operations).toEqual([{ kind: 'restock', item: { kind: 'existing', itemId: expect.any(String) }, quantity: 1, expiresOn: null }])
	})

	it('rejects a body that is not a JPEG without calling the AI', async () => {
		const { post, ai } = await setup()
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
		expect((await post(jpeg(100), { 'content-type': 'application/json' })).status).toBe(400)
		expect((await post(jpeg(100), {})).status).toBe(400)
		expect((await post(png)).status).toBe(400)
		expect((await post(new Uint8Array([0xff, 0xd8]))).status).toBe(400)
		expect((await post(new Uint8Array())).status).toBe(400)
		expect((await post(null)).status).toBe(400)
		expect(ai.calls).toHaveLength(0)
		expect(await countRows('ai_usage')).toBe(0)
	})

	it('accepts the content type with a parameter', async () => {
		const { post, ai } = await setup()
		expect((await post(jpeg(100), { 'content-type': 'image/jpeg; charset=binary' })).status).toBe(200)
		expect(ai.calls).toHaveLength(1)
	})

	it('answers 413 for a body over the limit without calling the AI', async () => {
		const { receipt, ai } = await setup()
		const res = await receipt(jpeg(MAX_RECEIPT_BYTES + 1))
		expect(res.status).toBe(413)
		expect(await res.json()).toEqual({ error: 'image_too_large' })
		expect(ai.calls).toHaveLength(0)
		expect(await countRows('ai_usage')).toBe(0)
	})

	it('answers 502 when the AI call throws and records no usage', async () => {
		const h = harness({
			ai: async () => {
				throw new Error('network down')
			},
		})
		const m = await member(h, 'alice')
		const res = await h.request('/api/proposals/receipt', h.as(m.cookie, { method: 'POST', headers: JPEG_TYPE, body: jpeg(100) }))
		expect(res.status).toBe(502)
		expect(await res.json()).toEqual({ error: 'ai_unavailable' })
		expect(await countRows('ai_usage')).toBe(0)
	})

	it('answers 422 for a reply that is not a receipt proposal and still records the call', async () => {
		const { receipt } = await setup(() => '読み取れませんでした')
		const res = await receipt()
		expect(res.status).toBe(422)
		expect(await res.json()).toEqual({ error: 'unparseable' })
		expect(await usageRows()).toHaveLength(1)
	})

	it('answers 422 for a line that points at an item outside the household master, and still records the call', async () => {
		const { h, ids, receipt } = await setup((ids) =>
			JSON.stringify({ purchasedOn: null, lines: [{ receiptName: 'x', item: { kind: 'existing', itemId: ids.foreign }, quantity: 1, expiresOn: null }] }),
		)
		ids.foreign = crypto.randomUUID()
		expect((await receipt()).status).toBe(422)
		ids.foreign = (await (await member(h, 'bob')).item({ name: 'ほかの家の牛乳' })).id
		expect((await receipt()).status).toBe(422)
		expect(await usageRows()).toHaveLength(2)
	})

	it('answers 401 without a session', async () => {
		const { h, ai } = await setup()
		const res = await h.request('/api/proposals/receipt', { method: 'POST', headers: JPEG_TYPE, body: jpeg(100) })
		expect(res.status).toBe(401)
		expect(ai.calls).toHaveLength(0)
	})
})

describe('the receipt image is never written', () => {
	// D1 に渡る SQL と bind の値を全部集める。batch の文も、prepare().bind() で作ったものを通る。
	function spyOnDb(real: D1Database) {
		const sqls: string[] = []
		const params: unknown[] = []
		const wrapStatement = (statement: D1PreparedStatement): D1PreparedStatement =>
			new Proxy(statement, {
				get(target, prop) {
					if (prop === 'bind') {
						return (...args: unknown[]) => {
							params.push(...args)
							return target.bind(...args)
						}
					}
					const value = Reflect.get(target, prop)
					return typeof value === 'function' ? value.bind(target) : value
				},
			})
		const db = new Proxy(real, {
			get(target, prop) {
				if (prop === 'prepare') {
					return (sql: string) => {
						sqls.push(sql)
						return wrapStatement(target.prepare(sql))
					}
				}
				const value = Reflect.get(target, prop)
				return typeof value === 'function' ? value.bind(target) : value
			},
		})
		return { db, sqls, params }
	}

	const carriesImage = (value: unknown, base64: string): boolean => {
		const probe = base64.slice(base64.length >> 1, (base64.length >> 1) + 48)
		if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return (value as ArrayBuffer).byteLength > 1000
		return typeof value === 'string' && (value.includes(probe) || value.length >= base64.length >> 1)
	}

	it('reaches the AI but no bound parameter, SQL text or console output, and leaves one receipt usage row', async () => {
		const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name))
		const bytes = jpeg(60_000, 11)
		const base64 = Buffer.from(bytes).toString('base64')
		const spy = spyOnDb(testEnv().DB)
		const ids: Record<string, string> = {}
		const ai = fakeAi(() => receiptReply(ids))
		const h = harness({ ai, now: () => NOW, env: { DB: spy.db } })
		const m = await member(h, 'alice')
		ids.milk = (await m.item({ name: '牛乳' })).id
		ids.egg = (await m.item({ name: '卵' })).id
		spy.params.length = 0
		spy.sqls.length = 0
		logs.forEach((log) => log.mockClear())

		const res = await h.request('/api/proposals/receipt', h.as(m.cookie, { method: 'POST', headers: JPEG_TYPE, body: bytes }))
		expect(res.status).toBe(200)
		expect(ai.calls[0]?.image?.base64).toBe(base64)

		expect(spy.params.length).toBeGreaterThan(0)
		expect(spy.params.filter((p) => carriesImage(p, base64))).toEqual([])
		expect(spy.sqls.filter((sql) => sql.includes(base64.slice(0, 48)) || sql.length > 5000)).toEqual([])
		for (const log of logs) {
			for (const call of log.mock.calls) {
				expect(call.filter((arg) => carriesImage(arg, base64) || carriesImage(JSON.stringify(arg), base64))).toEqual([])
			}
		}
		const usage = await usageRows()
		expect(usage).toHaveLength(1)
		expect(usage[0]?.kind).toBe('receipt')
	})

	it('detects an image that is bound (the check can fail)', () => {
		const base64 = Buffer.from(jpeg(5000)).toString('base64')
		expect(carriesImage(base64, base64)).toBe(true)
		expect(carriesImage(jpeg(5000), base64)).toBe(true)
		expect(carriesImage('牛乳', base64)).toBe(false)
	})

	it('has no R2 bucket configured', () => {
		expect(wranglerConfig).not.toMatch(/r2_buckets/)
	})
})

describe('boughtRecently', () => {
	// リストで「買った」にした時刻を、反映する今（deps.now）から時間をさかのぼって決める。
	async function boughtAgo(hoursAgo: number) {
		let now = NOW
		const { h, m, items, receipt, ai } = await setup((ids) => JSON.stringify({ purchasedOn: null, lines: [{ receiptName: 'x', item: { kind: 'existing', itemId: ids.milk }, quantity: 1, expiresOn: null }] }), { now: () => now })
		void h
		await m.send('POST', '/api/shopping', { lines: [{ itemId: items.milk.id, quantity: 1 }] })
		const entry = (await testEnv().DB.prepare('SELECT id FROM shopping_list_entry').first<{ id: string }>())?.id
		now = new Date(NOW.getTime() - hoursAgo * HOUR_MS)
		expect((await m.send('POST', `/api/shopping/${entry}/check`, { requestId: crypto.randomUUID(), quantity: 1, expiresOn: null })).status).toBe(200)
		now = NOW
		const res = await receipt()
		expect(res.status).toBe(200)
		return { body: receiptProposalResponseSchema.parse(await res.json()), m, ai }
	}

	it('is true for an entry bought 23 hours before now', async () => {
		const { body } = await boughtAgo(BOUGHT_VISIBLE_HOURS - 1)
		expect(body.items[0]).toMatchObject({ name: '牛乳', boughtRecently: true, onList: false })
	})

	it('is false for an entry bought 25 hours before now', async () => {
		const { body } = await boughtAgo(BOUGHT_VISIBLE_HOURS + 1)
		expect(body.items[0]).toMatchObject({ name: '牛乳', boughtRecently: false })
	})

	it('is false for an entry that is still open, and for an item never on the list', async () => {
		const { m, items, receipt } = await setup((ids) =>
			JSON.stringify({ purchasedOn: null, lines: [ids.milk, ids.egg].map((itemId) => ({ receiptName: 'x', item: { kind: 'existing', itemId }, quantity: 1, expiresOn: null })) }),
		)
		await m.send('POST', '/api/shopping', { lines: [{ itemId: items.milk.id, quantity: 1 }] })
		const body = receiptProposalResponseSchema.parse(await (await receipt()).json())
		expect(body.items.map((i) => [i.name, i.onList, i.boughtRecently]).sort()).toEqual([['卵', false, false], ['牛乳', true, false]])
	})

	it('is the same in the text proposal', async () => {
		let now = NOW
		const ai = fakeAi((call) => JSON.stringify({ operations: [{ kind: 'restock', item: { kind: 'existing', itemId: /([0-9a-f-]{36}) \| 牛乳/.exec(call.system)?.[1] }, quantity: 1, expiresOn: null }] }))
		const h = harness({ ai, now: () => now })
		const m = await member(h, 'alice')
		const milk = await m.item({ name: '牛乳' })
		await m.send('POST', '/api/shopping', { lines: [{ itemId: milk.id, quantity: 1 }] })
		const entry = (await testEnv().DB.prepare('SELECT id FROM shopping_list_entry').first<{ id: string }>())?.id
		now = new Date(NOW.getTime() - 2 * HOUR_MS)
		await m.send('POST', `/api/shopping/${entry}/check`, { requestId: crypto.randomUUID(), quantity: 1, expiresOn: null })
		now = NOW
		const res = await m.send('POST', '/api/proposals/text', { text: '牛乳を買った' })
		expect(proposalResponseSchema.parse(await res.json()).items[0]).toMatchObject({ boughtRecently: true })
	})
})

describe('POST /api/proposals/apply with source receipt', () => {
	const existing = (itemId: string) => ({ kind: 'existing', itemId })
	const rows = async <T>(sql: string, ...binds: unknown[]) => (await testEnv().DB.prepare(sql).bind(...binds).all<T>()).results

	async function applySetup() {
		const h = harness({ now: () => NOW })
		const m = await member(h, 'alice')
		const milk = await m.item({ name: '牛乳', unit: '本' })
		const apply = (body: Record<string, unknown>) =>
			m.send('POST', '/api/proposals/apply', { requestId: crypto.randomUUID(), source: 'receipt', purchasedOn: null, newItems: [], ...body })
		return { m, milk, apply }
	}

	it('restocks a lot with the printed date and learns the shelf life from it', async () => {
		const { milk, apply } = await applySetup()
		const res = await apply({ purchasedOn: '2026-12-20', operations: [{ kind: 'restock', item: existing(milk.id), quantity: 2, expiresOn: '2026-12-27' }] })
		expect(res.status).toBe(200)
		expect(await rows('SELECT purchased_on, expires_on, remaining FROM lot')).toEqual([{ purchased_on: '2026-12-20', expires_on: '2026-12-27', remaining: 2 }])
		expect(await rows('SELECT shelf_life_days FROM item WHERE id = ?', milk.id)).toEqual([{ shelf_life_days: 7 }])
		expect(await rows('SELECT source FROM stock_event')).toEqual([{ source: 'receipt' }])
	})

	it('dates the lot today when purchasedOn is null, and accepts today', async () => {
		const { milk, apply } = await applySetup()
		expect((await apply({ purchasedOn: null, operations: [{ kind: 'restock', item: existing(milk.id), quantity: 1, expiresOn: '2026-12-29' }] })).status).toBe(200)
		expect((await apply({ purchasedOn: '2026-12-22', operations: [{ kind: 'restock', item: existing(milk.id), quantity: 1, expiresOn: null }] })).status).toBe(200)
		expect(await rows('SELECT purchased_on FROM lot ORDER BY created_at, id')).toEqual([{ purchased_on: '2026-12-22' }, { purchased_on: '2026-12-22' }])
		expect(await rows('SELECT shelf_life_days FROM item WHERE id = ?', milk.id)).toEqual([{ shelf_life_days: 7 }])
	})

	it('rejects a purchasedOn after today in Tokyo with 400 and writes nothing', async () => {
		const { milk, apply } = await applySetup()
		const res = await apply({ purchasedOn: '2026-12-23', operations: [{ kind: 'restock', item: existing(milk.id), quantity: 1, expiresOn: null }] })
		expect(res.status).toBe(400)
		expect(await res.json()).toEqual({ error: 'invalid_request' })
		expect([await countRows('lot'), await countRows('stock_event')]).toEqual([0, 0])
	})

	it('rejects a receipt apply without purchasedOn, and ignores purchasedOn on a text apply', async () => {
		const { m, milk } = await applySetup()
		const base = { requestId: crypto.randomUUID(), newItems: [], operations: [{ kind: 'restock', item: existing(milk.id), quantity: 1, expiresOn: null }] }
		expect((await m.send('POST', '/api/proposals/apply', { ...base, source: 'receipt' })).status).toBe(400)
		expect((await m.send('POST', '/api/proposals/apply', { ...base, source: 'text', purchasedOn: '2026-12-01' })).status).toBe(200)
		expect(await rows('SELECT purchased_on FROM lot')).toEqual([{ purchased_on: '2026-12-22' }])
	})

	it('marks the open list entry of a restocked item bought in the same event', async () => {
		const { m, milk, apply } = await applySetup()
		const tofu = await m.item({ name: '豆腐' })
		await m.send('POST', '/api/shopping', { lines: [{ itemId: milk.id, quantity: 2 }, { itemId: tofu.id, quantity: 1 }] })
		expect((await apply({ purchasedOn: '2026-12-21', operations: [{ kind: 'restock', item: existing(milk.id), quantity: 2, expiresOn: null }] })).status).toBe(200)
		const [event] = await rows<{ id: string }>('SELECT id FROM stock_event')
		expect(await rows('SELECT item_id, state, event_id, bought_at FROM shopping_list_entry ORDER BY state')).toEqual([
			{ item_id: milk.id, state: 'bought', event_id: event?.id, bought_at: NOW.toISOString() },
			{ item_id: tofu.id, state: 'open', event_id: null, bought_at: null },
		])
	})
})
