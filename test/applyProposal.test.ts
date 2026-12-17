import { beforeEach, describe, expect, it } from 'vitest'
import { stockErrorSchema, stockResponseSchema } from '../src/shared/api'
import { countRows, harness, resetDb, testEnv, type Harness } from './helpers'
import { member } from './member'

beforeEach(resetDb)

const DB = () => testEnv().DB
const rows = async <T>(sql: string, ...binds: unknown[]) => (await DB().prepare(sql).bind(...binds).all<T>()).results
const one = async (sql: string, ...binds: unknown[]) => (await DB().prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0

async function setup(h: Harness = harness(), sub = 'alice') {
	const m = await member(h, sub)
	const apply = (body: Record<string, unknown>) =>
		m.send('POST', '/api/proposals/apply', { requestId: crypto.randomUUID(), source: 'text', newItems: [], ...body })
	const restock = (itemId: string, quantity: number) =>
		m.send('POST', '/api/stock/restock', { requestId: crypto.randomUUID(), itemId, quantity, expiresOn: null })
	const quantities = async (res: Response) => {
		expect(res.status).toBe(200)
		return Object.fromEntries(stockResponseSchema.parse(await res.json()).items.map((i) => [i.itemId, i.quantity]))
	}
	const entries = (itemId: string) =>
		rows<{ state: string; quantity: number; event_id: string | null }>(
			'SELECT state, quantity, event_id FROM shopping_list_entry WHERE item_id = ? ORDER BY state',
			itemId,
		)
	const snapshot = async () => ({
		items: await rows('SELECT id, name FROM item ORDER BY id'),
		lots: await rows('SELECT id, remaining FROM lot ORDER BY id'),
		events: await countRows('stock_event'),
		lines: await countRows('stock_event_line'),
		list: await rows('SELECT id, state, quantity FROM shopping_list_entry ORDER BY id'),
	})
	return { h, m, apply, restock, quantities, entries, snapshot }
}

const existing = (itemId: string) => ({ kind: 'existing', itemId })
const key = (k: string) => ({ kind: 'new', key: k })

describe('POST /api/proposals/apply', () => {
	it('applies the five confirmed operations in one event and updates stock and list', async () => {
		const { m, apply, restock, quantities, entries } = await setup()
		const milk = await m.item({ name: '牛乳', unit: '本' })
		const egg = await m.item({ name: '卵', minQuantity: 2 })
		const yogurt = await m.item({ name: 'ヨーグルト' })
		const shoyu = await m.item({ name: '醤油', minQuantity: 1 })
		const detergent = await m.item({ name: '洗剤' })
		await restock(shoyu.id, 1)
		await m.send('POST', '/api/shopping', { lines: [{ itemId: egg.id, quantity: 2 }] })

		const res = await apply({
			operations: [
				{ kind: 'restock', item: existing(milk.id), quantity: 2, expiresOn: '2026-12-24' },
				{ kind: 'restock', item: existing(egg.id), quantity: 1, expiresOn: null },
				{ kind: 'restock', item: existing(yogurt.id), quantity: 1, expiresOn: null },
				{ kind: 'consume', itemId: shoyu.id, amount: { all: true } },
				{ kind: 'addToList', item: existing(detergent.id), quantity: null },
			],
		})
		expect(await quantities(res)).toEqual({ [milk.id]: 2, [egg.id]: 1, [yogurt.id]: 1, [shoyu.id]: 0, [detergent.id]: 0 })
		expect(await one('SELECT COUNT(*) AS n FROM stock_event WHERE source = ?', 'text')).toBe(1)
		expect(await entries(egg.id)).toMatchObject([{ state: 'bought' }])
		expect(await entries(detergent.id)).toMatchObject([{ state: 'open', quantity: 1 }])
		const [kept] = await rows<{ expires_on: string | null }>('SELECT expires_on FROM lot WHERE item_id = ?', milk.id)
		expect(kept?.expires_on).toBe('2026-12-24')
	})

	it('applies the same requestId once, and answers the second send with the current quantities', async () => {
		const { m, restock, quantities, snapshot } = await setup()
		const milk = await m.item({ name: '牛乳' })
		await restock(milk.id, 4)
		const body = {
			requestId: crypto.randomUUID(),
			source: 'text',
			newItems: [],
			operations: [
				{ kind: 'consume', itemId: milk.id, amount: { quantity: 3 } },
				{ kind: 'restock', item: existing(milk.id), quantity: 1, expiresOn: null },
			],
		}
		const first = await quantities(await m.send('POST', '/api/proposals/apply', body))
		const after = await snapshot()
		const second = await quantities(await m.send('POST', '/api/proposals/apply', body))
		expect(first).toEqual({ [milk.id]: 2 })
		expect(second).toEqual(first)
		expect(await snapshot()).toEqual(after)
	})

	it('lets a list-only apply run twice with one event and one entry', async () => {
		const { m, apply, snapshot } = await setup()
		const soap = await m.item({ name: '石けん' })
		const body = { requestId: crypto.randomUUID(), operations: [{ kind: 'addToList', item: existing(soap.id), quantity: 2 }] }
		const first = await apply(body)
		expect(first.status).toBe(200)
		const after = await snapshot()
		expect(after.events).toBe(1)
		expect(after.lines).toBe(0)
		expect(after.list).toMatchObject([{ state: 'open', quantity: 2 }])
		const second = await apply(body)
		expect(second.status).toBe(200)
		expect(await snapshot()).toEqual(after)
		expect(await quantities0(second, soap.id)).toBe(0)
	})

	it('creates one item for a new key used by both a restock and an addToList', async () => {
		const { m, apply, quantities, entries } = await setup()
		const cat = await m.category(1)
		const res = await apply({
			newItems: [{ key: 'n1', name: 'にんじん', categoryId: cat.id }],
			operations: [
				{ kind: 'restock', item: key('n1'), quantity: 3, expiresOn: null },
				{ kind: 'addToList', item: key('n1'), quantity: null },
			],
		})
		const created = await rows<{ id: string; unit: string; category_id: string; min_quantity: number | null }>("SELECT id, unit, category_id, min_quantity FROM item WHERE name = 'にんじん'")
		expect(created).toHaveLength(1)
		expect(created[0]).toMatchObject({ unit: '個', category_id: cat.id, min_quantity: null })
		expect(await quantities(res)).toEqual({ [created[0]?.id as string]: 3 })
		expect(await one('SELECT COUNT(*) AS n FROM lot WHERE item_id = ?', created[0]?.id)).toBe(1)
		expect(await entries(created[0]?.id as string)).toMatchObject([{ state: 'open', quantity: 1 }])
	})

	it('reuses an existing item of the same name instead of creating a second one', async () => {
		const { m, apply, quantities } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const archived = await m.item({ name: 'パン' })
		await m.send('DELETE', `/api/items/${archived.id}`)
		const cat = await m.category(0)
		const res = await apply({
			newItems: [
				{ key: 'a', name: '  牛乳  ', categoryId: cat.id },
				{ key: 'b', name: 'パン', categoryId: cat.id },
			],
			operations: [
				{ kind: 'restock', item: key('a'), quantity: 2, expiresOn: null },
				{ kind: 'restock', item: key('b'), quantity: 1, expiresOn: null },
			],
		})
		const result = await quantities(res)
		expect(result[milk.id]).toBe(2)
		expect(await one("SELECT COUNT(*) AS n FROM item WHERE name = '牛乳'")).toBe(1)
		expect(await one("SELECT COUNT(*) AS n FROM item WHERE name = 'パン'")).toBe(2)
	})

	it('uses one item for two new keys that share a name', async () => {
		const { m, apply } = await setup()
		const cat = await m.category(0)
		const res = await apply({
			newItems: [
				{ key: 'a', name: 'ねぎ', categoryId: cat.id },
				{ key: 'b', name: 'ねぎ', categoryId: cat.id },
			],
			operations: [
				{ kind: 'restock', item: key('a'), quantity: 1, expiresOn: null },
				{ kind: 'restock', item: key('b'), quantity: 1, expiresOn: null },
			],
		})
		expect(res.status).toBe(200)
		expect(await one("SELECT COUNT(*) AS n FROM item WHERE name = 'ねぎ'")).toBe(1)
		expect(await one('SELECT COUNT(*) AS n FROM lot')).toBe(2)
	})

	it('does not create a new item nobody references', async () => {
		const { m, apply } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const cat = await m.category(0)
		await apply({
			newItems: [{ key: 'unused', name: 'ゴースト', categoryId: cat.id }],
			operations: [{ kind: 'restock', item: existing(milk.id), quantity: 1, expiresOn: null }],
		})
		expect(await one("SELECT COUNT(*) AS n FROM item WHERE name = 'ゴースト'")).toBe(0)
	})

	it('applies consumes of one item in order, with an all taking what is left', async () => {
		const { m, apply, restock, quantities } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const egg = await m.item({ name: '卵' })
		await restock(milk.id, 10)
		await restock(egg.id, 4)
		const res = await apply({
			operations: [
				{ kind: 'consume', itemId: milk.id, amount: { quantity: 2 } },
				{ kind: 'consume', itemId: milk.id, amount: { quantity: 3 } },
				{ kind: 'consume', itemId: egg.id, amount: { quantity: 1 } },
				{ kind: 'consume', itemId: egg.id, amount: { all: true } },
			],
		})
		expect(await quantities(res)).toEqual({ [milk.id]: 5, [egg.id]: 0 })
		expect(await one('SELECT COUNT(*) AS n FROM stock_event_line WHERE item_id = ? AND delta < 0', milk.id)).toBe(1)
	})

	it('consumes what the same apply restocked earlier: 3 tomatoes bought, 1 used, with none in stock', async () => {
		const { m, apply, quantities } = await setup()
		const tomato = await m.item({ name: 'トマト' })
		const res = await apply({
			operations: [
				{ kind: 'restock', item: existing(tomato.id), quantity: 3, expiresOn: null },
				{ kind: 'consume', itemId: tomato.id, amount: { quantity: 1 } },
			],
		})
		expect(await quantities(res)).toEqual({ [tomato.id]: 2 })
		expect(await one('SELECT SUM(remaining) AS n FROM lot WHERE item_id = ?', tomato.id)).toBe(2)
		expect(await one('SELECT SUM(delta) AS n FROM stock_event_line WHERE item_id = ?', tomato.id)).toBe(2)
	})

	it('restocks after a consume-all in the written order: butter used up, then bought again', async () => {
		const { m, apply, restock, quantities } = await setup()
		const butter = await m.item({ name: 'バター' })
		await restock(butter.id, 1)
		const res = await apply({
			operations: [
				{ kind: 'consume', itemId: butter.id, amount: { all: true } },
				{ kind: 'restock', item: existing(butter.id), quantity: 1, expiresOn: null },
			],
		})
		expect(await quantities(res)).toEqual({ [butter.id]: 1 })
		expect(await rows('SELECT remaining FROM lot WHERE item_id = ? ORDER BY remaining', butter.id)).toEqual([{ remaining: 0 }, { remaining: 1 }])
		expect(await one('SELECT SUM(delta) AS n FROM stock_event_line WHERE item_id = ?', butter.id)).toBe(1)
	})

	it('keeps the ledger balanced when a restock is used up inside the same apply', async () => {
		const { m, apply, quantities } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const res = await apply({
			operations: [
				{ kind: 'restock', item: existing(milk.id), quantity: 2, expiresOn: null },
				{ kind: 'consume', itemId: milk.id, amount: { all: true } },
			],
		})
		expect(await quantities(res)).toEqual({ [milk.id]: 0 })
		expect(await one('SELECT COALESCE(SUM(delta), 0) AS n FROM stock_event_line WHERE item_id = ?', milk.id)).toBe(0)
		expect(await one('SELECT COALESCE(SUM(remaining), 0) AS n FROM lot WHERE item_id = ?', milk.id)).toBe(0)
	})

	it('takes from the soonest-expiring lot, including a lot restocked earlier in the same apply', async () => {
		const { m, apply, quantities } = await setup()
		const milk = await m.item({ name: '牛乳' })
		await m.send('POST', '/api/stock/restock', { requestId: crypto.randomUUID(), itemId: milk.id, quantity: 2, expiresOn: '2026-12-30' })
		const res = await apply({
			operations: [
				{ kind: 'restock', item: existing(milk.id), quantity: 2, expiresOn: '2026-12-20' },
				{ kind: 'consume', itemId: milk.id, amount: { quantity: 3 } },
			],
		})
		expect(await quantities(res)).toEqual({ [milk.id]: 1 })
		expect(await rows('SELECT expires_on, remaining FROM lot WHERE item_id = ? AND remaining > 0', milk.id)).toEqual([{ expires_on: '2026-12-30', remaining: 1 }])
	})

	it('answers insufficient_stock with the quantity available at that point in the order', async () => {
		const { m, apply, restock, snapshot } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const egg = await m.item({ name: '卵' })
		await restock(milk.id, 2)
		const before = await snapshot()
		const tooMuch = await apply({
			operations: [
				{ kind: 'restock', item: existing(milk.id), quantity: 1, expiresOn: null },
				{ kind: 'consume', itemId: milk.id, amount: { quantity: 4 } },
			],
		})
		expect(tooMuch.status).toBe(409)
		expect(stockErrorSchema.parse(await tooMuch.json())).toEqual({ error: 'insufficient_stock', itemId: milk.id, available: 3 })
		const tooEarly = await apply({
			operations: [
				{ kind: 'consume', itemId: egg.id, amount: { quantity: 1 } },
				{ kind: 'restock', item: existing(egg.id), quantity: 3, expiresOn: null },
			],
		})
		expect(tooEarly.status).toBe(409)
		expect(stockErrorSchema.parse(await tooEarly.json())).toEqual({ error: 'insufficient_stock', itemId: egg.id, available: 0 })
		expect(await snapshot()).toEqual(before)
	})

	it('sizes a null list quantity from the stock after the apply and the minimum', async () => {
		const { m, apply, restock, entries } = await setup()
		const egg = await m.item({ name: '卵', minQuantity: 5 })
		const rice = await m.item({ name: '米', minQuantity: 4 })
		const tea = await m.item({ name: 'お茶' })
		await restock(egg.id, 3)
		await restock(rice.id, 2)
		await m.send('POST', '/api/shopping', { lines: [{ itemId: rice.id, quantity: 2 }] })
		await apply({
			operations: [
				{ kind: 'consume', itemId: egg.id, amount: { quantity: 1 } },
				{ kind: 'addToList', item: existing(egg.id), quantity: null },
				{ kind: 'restock', item: existing(rice.id), quantity: 1, expiresOn: null },
				{ kind: 'addToList', item: existing(rice.id), quantity: null },
				{ kind: 'addToList', item: existing(tea.id), quantity: null },
			],
		})
		expect(await entries(egg.id)).toMatchObject([{ quantity: 3 }])
		expect(await entries(rice.id)).toMatchObject([{ state: 'bought' }, { state: 'open', quantity: 1 }])
		expect(await entries(tea.id)).toMatchObject([{ quantity: 1 }])
	})

	it('keeps only the first addToList for an item and leaves an existing open entry alone', async () => {
		const { m, apply, entries } = await setup()
		const soap = await m.item({ name: '石けん' })
		const tea = await m.item({ name: 'お茶' })
		await m.send('POST', '/api/shopping', { lines: [{ itemId: tea.id, quantity: 4 }] })
		await apply({
			operations: [
				{ kind: 'addToList', item: existing(soap.id), quantity: 2 },
				{ kind: 'addToList', item: existing(soap.id), quantity: 9 },
				{ kind: 'addToList', item: existing(tea.id), quantity: 1 },
			],
		})
		expect(await entries(soap.id)).toMatchObject([{ quantity: 2 }])
		expect(await entries(tea.id)).toMatchObject([{ state: 'open', quantity: 4 }])
	})

	it('treats a consume of "all" on an empty item as a no-op that still counts as one event', async () => {
		const { m, apply, quantities, snapshot } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const res = await apply({ operations: [{ kind: 'consume', itemId: milk.id, amount: { all: true } }] })
		expect(await quantities(res)).toEqual({ [milk.id]: 0 })
		expect((await snapshot()).events).toBe(1)
	})

	it('answers 409 insufficient_stock and changes nothing, not even a new item', async () => {
		const { m, apply, restock, snapshot } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const egg = await m.item({ name: '卵' })
		await restock(milk.id, 2)
		const cat = await m.category(0)
		const before = await snapshot()
		const res = await apply({
			newItems: [{ key: 'n', name: 'ねぎ', categoryId: cat.id }],
			operations: [
				{ kind: 'restock', item: key('n'), quantity: 1, expiresOn: null },
				{ kind: 'restock', item: existing(egg.id), quantity: 1, expiresOn: null },
				{ kind: 'addToList', item: existing(egg.id), quantity: 1 },
				{ kind: 'consume', itemId: milk.id, amount: { quantity: 3 } },
			],
		})
		expect(res.status).toBe(409)
		expect(stockErrorSchema.parse(await res.json())).toEqual({ error: 'insufficient_stock', itemId: milk.id, available: 2 })
		expect(await snapshot()).toEqual(before)
	})

	it('answers 404 for another household item in every operation kind, and changes nothing', async () => {
		const h = harness()
		const mine = await setup(h, 'alice')
		const other = await member(h, 'bob')
		const foreign = await other.item({ name: 'ほかの牛乳' })
		await other.send('POST', '/api/stock/restock', { requestId: crypto.randomUUID(), itemId: foreign.id, quantity: 3, expiresOn: null })
		const before = await mine.snapshot()
		const ops = [
			{ kind: 'consume', itemId: foreign.id, amount: { quantity: 1 } },
			{ kind: 'restock', item: existing(foreign.id), quantity: 1, expiresOn: null },
			{ kind: 'addToList', item: existing(foreign.id), quantity: 1 },
		]
		for (const op of ops) {
			const res = await mine.apply({ operations: [op] })
			expect(res.status, op.kind).toBe(404)
			expect(await res.json()).toEqual({ error: 'itemNotFound' })
		}
		expect(await mine.snapshot()).toEqual(before)
	})

	it('answers 404 for a new item in another household category, and for an archived item', async () => {
		const h = harness()
		const mine = await setup(h, 'alice')
		const other = await member(h, 'bob')
		const foreignCategory = await other.category(0)
		const res = await mine.apply({
			newItems: [{ key: 'n', name: 'ねぎ', categoryId: foreignCategory.id }],
			operations: [{ kind: 'restock', item: key('n'), quantity: 1, expiresOn: null }],
		})
		expect(res.status).toBe(404)
		expect(await one("SELECT COUNT(*) AS n FROM item WHERE name = 'ねぎ'")).toBe(0)

		const gone = await mine.m.item({ name: '古い品目' })
		await mine.m.send('DELETE', `/api/items/${gone.id}`)
		expect((await mine.apply({ operations: [{ kind: 'addToList', item: existing(gone.id), quantity: 1 }] })).status).toBe(404)
	})

	it('rejects malformed requests with 400 and writes nothing', async () => {
		const { m, apply, snapshot } = await setup()
		const milk = await m.item({ name: '牛乳' })
		const before = await snapshot()
		expect((await apply({ operations: [] })).status).toBe(400)
		expect((await apply({ operations: [{ kind: 'restock', item: key('missing'), quantity: 1, expiresOn: null }] })).status).toBe(400)
		expect((await apply({ source: 'voice', operations: [{ kind: 'addToList', item: existing(milk.id), quantity: 1 }] })).status).toBe(400)
		expect((await apply({ requestId: '', operations: [{ kind: 'addToList', item: existing(milk.id), quantity: 1 }] })).status).toBe(400)
		expect(await snapshot()).toEqual(before)
	})

	it('restocks a lot dated today in Tokyo and records the apply source', async () => {
		const h = harness({ now: () => new Date('2026-12-17T16:00:00Z') })
		const { m, apply } = await setup(h)
		const milk = await m.item({ name: '牛乳' })
		await apply({ operations: [{ kind: 'restock', item: existing(milk.id), quantity: 1, expiresOn: null }] })
		expect(await one("SELECT COUNT(*) AS n FROM lot WHERE purchased_on = '2026-12-18'")).toBe(1)
	})
})

describe('concurrent applies', () => {
	it('lets only one of two applies consume 3 from a stock of 5', async () => {
		const { m, apply, restock } = await setup()
		const milk = await m.item({ name: '牛乳' })
		await restock(milk.id, 5)
		const results = await Promise.all(
			[0, 1].map(() => apply({ operations: [{ kind: 'consume', itemId: milk.id, amount: { quantity: 3 } }] })),
		)
		expect(results.map((r) => r.status).sort()).toEqual([200, 409])
		expect(await one('SELECT SUM(remaining) AS n FROM lot WHERE item_id = ?', milk.id)).toBe(2)
		expect(await one('SELECT COALESCE(SUM(delta), 0) AS n FROM stock_event_line WHERE item_id = ?', milk.id)).toBe(2)
	})

	it('applies one requestId sent five times at once only once', async () => {
		const { m, apply, restock } = await setup()
		const milk = await m.item({ name: '牛乳' })
		await restock(milk.id, 10)
		const body = { requestId: crypto.randomUUID(), operations: [{ kind: 'consume', itemId: milk.id, amount: { quantity: 4 } }] }
		const results = await Promise.all(Array.from({ length: 5 }, () => apply(body)))
		expect(results.map((r) => r.status)).toEqual(Array(5).fill(200))
		expect(await one('SELECT SUM(remaining) AS n FROM lot WHERE item_id = ?', milk.id)).toBe(6)
		expect(await one('SELECT COUNT(*) AS n FROM stock_event WHERE request_id = ?', body.requestId)).toBe(1)
	})
})

async function quantities0(res: Response, itemId: string) {
	return Object.fromEntries(stockResponseSchema.parse(await res.json()).items.map((i) => [i.itemId, i.quantity]))[itemId]
}
