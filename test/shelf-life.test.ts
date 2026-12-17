import { beforeEach, describe, expect, it } from 'vitest'
import { expiryEstimateResponseSchema, shoppingResponseSchema } from '../src/shared/api'
import type { AiClient } from '../src/server/ai/model'
import type { Env } from '../src/server/env'
import { fakeAi, harness, resetDb, testEnv } from './helpers'
import { member } from './member'

beforeEach(resetDb)

const NOW = new Date('2026-12-17T03:00:00Z')
const DB = () => testEnv().DB
const rows = async <T>(sql: string, ...binds: unknown[]) => (await DB().prepare(sql).bind(...binds).all<T>()).results
const shelfLife = async (itemId: string) =>
	(await DB().prepare('SELECT shelf_life_days AS days FROM item WHERE id = ?').bind(itemId).first<{ days: number | null }>())?.days
const usage = () => rows<{ kind: string; model: string; cost: number }>('SELECT kind, model, cost_micro_yen AS cost FROM ai_usage')

async function setup(reply = '{"expiresOn":"2026-12-24"}', client?: AiClient, env: Partial<Env> = {}) {
	const ai = fakeAi(reply)
	const h = harness({ ai: client ?? ai, now: () => NOW, env })
	const m = await member(h, 'alice')
	const restock = (itemId: string, expiresOn: string | null, extra: Record<string, unknown> = {}) =>
		m.send('POST', '/api/stock/restock', { requestId: crypto.randomUUID(), itemId, quantity: 1, expiresOn, ...extra })
	const apply = (operations: unknown[], newItems: unknown[] = []) =>
		m.send('POST', '/api/proposals/apply', { requestId: crypto.randomUUID(), source: 'text', newItems, operations })
	const estimate = async (itemId: string) => {
		const res = await m.send('GET', `/api/items/${itemId}/expiry-estimate`)
		return { status: res.status, body: res.status === 200 ? expiryEstimateResponseSchema.parse(await res.json()) : await res.json() }
	}
	return { h, m, ai, restock, apply, estimate }
}

describe('learning the shelf life from a restock', () => {
	it('stores expiresOn - purchasedOn from a manual restock', async () => {
		const { m, restock } = await setup()
		const milk = await m.item({ name: '牛乳' })
		expect(await shelfLife(milk.id)).toBeNull()
		expect((await restock(milk.id, '2026-12-24')).status).toBe(200)
		expect(await shelfLife(milk.id)).toBe(7)
		await restock(milk.id, '2026-12-27', { purchasedOn: '2026-12-10' })
		expect(await shelfLife(milk.id)).toBe(17)
	})

	it('never changes it for a restock without an expiry', async () => {
		const { m, restock } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const tea = await m.item({ name: 'お茶' })
		await restock(milk.id, '2026-12-24')
		await restock(milk.id, null)
		expect(await shelfLife(milk.id)).toBe(7)
		await restock(tea.id, null)
		expect(await shelfLife(tea.id)).toBeNull()
	})

	it('clamps to 0..3650 days', async () => {
		const { m, restock } = await setup()
		const wine = await m.item({ name: 'ワイン' })
		const old = await m.item({ name: '古い牛乳' })
		await restock(wine.id, '2099-12-31')
		expect(await shelfLife(wine.id)).toBe(3650)
		await restock(old.id, '2026-12-01')
		expect(await shelfLife(old.id)).toBe(0)
	})

	it('learns from checking a shopping entry', async () => {
		const { m } = await setup()
		const egg = await m.item({ name: '卵' })
		const plain = await m.item({ name: '塩' })
		await m.send('POST', '/api/shopping', { lines: [{ itemId: egg.id, quantity: 1 }, { itemId: plain.id, quantity: 1 }] })
		const { entries } = shoppingResponseSchema.parse(await (await m.send('GET', '/api/shopping')).json())
		const check = (itemId: string, expiresOn: string | null) =>
			m.send('POST', `/api/shopping/${entries.find((e) => e.itemId === itemId)?.id}/check`, { requestId: crypto.randomUUID(), quantity: 1, expiresOn })
		expect((await check(egg.id, '2026-12-31')).status).toBe(200)
		expect((await check(plain.id, null)).status).toBe(200)
		expect(await shelfLife(egg.id)).toBe(14)
		expect(await shelfLife(plain.id)).toBeNull()
	})

	it('learns from an applied proposal, for existing and new items, keeping the last dated restock', async () => {
		const { m, apply } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const rice = await m.item({ name: '米' })
		const cat = await m.category(0)
		const res = await apply(
			[
				{ kind: 'restock', item: { kind: 'existing', itemId: milk.id }, quantity: 1, expiresOn: '2026-12-20' },
				{ kind: 'restock', item: { kind: 'existing', itemId: milk.id }, quantity: 1, expiresOn: '2026-12-24' },
				{ kind: 'restock', item: { kind: 'existing', itemId: milk.id }, quantity: 1, expiresOn: null },
				{ kind: 'restock', item: { kind: 'existing', itemId: rice.id }, quantity: 1, expiresOn: null },
				{ kind: 'restock', item: { kind: 'new', key: 'n' }, quantity: 1, expiresOn: '2026-12-18' },
			],
			[{ key: 'n', name: 'ヨーグルト', categoryId: cat.id }],
		)
		expect(res.status).toBe(200)
		expect(await shelfLife(milk.id)).toBe(7)
		expect(await shelfLife(rice.id)).toBeNull()
		const [created] = await rows<{ id: string }>("SELECT id FROM item WHERE name = 'ヨーグルト'")
		expect(await shelfLife(created?.id as string)).toBe(1)
	})

	it('learns nothing when the apply fails', async () => {
		const { m, apply } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const res = await apply([
			{ kind: 'restock', item: { kind: 'existing', itemId: milk.id }, quantity: 1, expiresOn: '2026-12-24' },
			{ kind: 'consume', itemId: milk.id, amount: { quantity: 5 } },
		])
		expect(res.status).toBe(409)
		expect(await shelfLife(milk.id)).toBeNull()
	})

	it('rejects a value outside the column check', async () => {
		const { m } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const set = (days: number | null) => DB().prepare('UPDATE item SET shelf_life_days = ? WHERE id = ?').bind(days, milk.id).run()
		await set(-1)
		await set(3650)
		await set(null)
		await expect(set(-2)).rejects.toThrow(/CHECK/)
		await expect(set(3651)).rejects.toThrow(/CHECK/)
	})
})

describe('GET /api/items/:id/expiry-estimate', () => {
	it('answers from a learned shelf life without calling the AI', async () => {
		const { m, ai, restock, estimate } = await setup()
		const milk = await m.item({ name: '牛乳' })
		await restock(milk.id, '2026-12-27')
		expect(await estimate(milk.id)).toEqual({ status: 200, body: { expiresOn: '2026-12-27', source: 'learned' } })
		expect(ai.calls).toHaveLength(0)
		expect(await usage()).toEqual([])
	})

	it('answers a zero-day shelf life as today', async () => {
		const { m, estimate } = await setup()
		const milk = await m.item({ name: '牛乳' })
		await DB().prepare('UPDATE item SET shelf_life_days = 0 WHERE id = ?').bind(milk.id).run()
		expect((await estimate(milk.id)).body).toEqual({ expiresOn: '2026-12-17', source: 'learned' })
	})

	it('answers null for an item known to have no expiry, without calling the AI', async () => {
		const { m, ai, estimate } = await setup()
		const soap = await m.item({ name: '洗剤' })
		await DB().prepare('UPDATE item SET shelf_life_days = -1 WHERE id = ?').bind(soap.id).run()
		expect(await estimate(soap.id)).toEqual({ status: 200, body: { expiresOn: null, source: 'learned' } })
		expect(ai.calls).toHaveLength(0)
	})

	it('asks the AI once for an unknown item, records one expiry usage row and remembers the answer', async () => {
		const { m, ai, estimate } = await setup()
		const milk = await m.item({ name: '牛乳' })
		expect(await estimate(milk.id)).toEqual({ status: 200, body: { expiresOn: '2026-12-24', source: 'ai' } })
		expect(ai.calls).toHaveLength(1)
		expect(ai.calls[0]?.user).toBe('品目: 牛乳\nカテゴリ: 生鮮食品\n購入日: 2026-12-17')
		expect(await usage()).toEqual([{ kind: 'expiry', model: 'gpt-6-luna', cost: 1000 * 15.5 + 100 * 77.5 }])
		expect(await shelfLife(milk.id)).toBe(7)
		expect(await estimate(milk.id)).toEqual({ status: 200, body: { expiresOn: '2026-12-24', source: 'learned' } })
		expect(ai.calls).toHaveLength(1)
		expect(await usage()).toHaveLength(1)
	})

	it('still reads the item name and its category when D1 rows are metered (staging)', async () => {
		const { m, ai, estimate } = await setup(undefined, undefined, { EXPOSE_D1_ROWS: '1' })
		const milk = await m.item({ name: '牛乳' })
		await estimate(milk.id)
		expect(ai.calls[0]?.user).toBe('品目: 牛乳\nカテゴリ: 生鮮食品\n購入日: 2026-12-17')
		await DB().prepare('UPDATE item SET shelf_life_days = 3 WHERE id = ?').bind(milk.id).run()
		expect((await estimate(milk.id)).body).toEqual({ expiresOn: '2026-12-20', source: 'learned' })
	})

	it('remembers an AI answer of null as "no expiry"', async () => {
		const { m, ai, estimate } = await setup('{"expiresOn":null}')
		const soap = await m.item({ name: '洗剤' })
		expect(await estimate(soap.id)).toEqual({ status: 200, body: { expiresOn: null, source: 'ai' } })
		expect(await shelfLife(soap.id)).toBe(-1)
		expect(await estimate(soap.id)).toEqual({ status: 200, body: { expiresOn: null, source: 'learned' } })
		expect(ai.calls).toHaveLength(1)
	})

	it('keeps the sheet blank and stores nothing for an answer it cannot read, and still counts the call', async () => {
		for (const reply of ['わかりません', '{"expiresOn":"来週"}', '{"expiresOn":"2026-12-01"}', '{"expiresOn":"2099-12-31"}']) {
			await resetDb()
			const { m, estimate } = await setup(reply)
			const milk = await m.item({ name: '牛乳' })
			expect(await estimate(milk.id), reply).toEqual({ status: 200, body: { expiresOn: null, source: 'none' } })
			expect(await shelfLife(milk.id), reply).toBeNull()
			expect(await usage(), reply).toHaveLength(1)
		}
	})

	it('answers a blank 200 without a usage row when the AI call throws', async () => {
		const { m, estimate } = await setup(undefined, async () => {
			throw new Error('boom')
		})
		const milk = await m.item({ name: '牛乳' })
		expect(await estimate(milk.id)).toEqual({ status: 200, body: { expiresOn: null, source: 'none' } })
		expect(await usage()).toEqual([])
		expect(await shelfLife(milk.id)).toBeNull()
	})

	it('does not overwrite a shelf life a purchase learned while the AI was answering', async () => {
		let release: () => void = () => {}
		const gate = new Promise<void>((resolve) => (release = resolve))
		const { m, restock, estimate } = await setup(undefined, async () => {
			await gate
			return { text: '{"expiresOn":"2026-12-24"}', inputTokens: 1, outputTokens: 1, model: 'gpt-6-luna' }
		})
		const milk = await m.item({ name: '牛乳' })
		const pending = estimate(milk.id)
		await new Promise((resolve) => setTimeout(resolve, 50))
		await restock(milk.id, '2026-12-30')
		release()
		expect((await pending).status).toBe(200)
		expect(await shelfLife(milk.id)).toBe(13)
	})

	it('answers 404 for another household, an archived item and a malformed id', async () => {
		const { h, m, estimate } = await setup()
		const other = await member(h, 'bob')
		const foreign = await other.item({ name: 'ほかの牛乳' })
		const gone = await m.item({ name: '古い品目' })
		await m.send('DELETE', `/api/items/${gone.id}`)
		expect((await estimate(foreign.id)).status).toBe(404)
		expect((await estimate(gone.id)).status).toBe(404)
		expect((await estimate('not-an-id')).status).toBe(404)
		expect((await estimate(crypto.randomUUID())).status).toBe(404)
		expect(await usage()).toEqual([])
	})
})
