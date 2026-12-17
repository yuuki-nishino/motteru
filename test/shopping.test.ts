import { beforeEach, describe, expect, it } from 'vitest'
import {
	type ShoppingEntryDto,
	type StoreDto,
	homeResponseSchema,
	itemDetailResponseSchema,
	itemSchema,
	shoppingErrorSchema,
	shoppingResponseSchema,
	stockResponseSchema,
} from '../src/shared/api'
import { boughtLabel, groupByStore } from '../src/shared/shopping'
import { BOUGHT_VISIBLE_HOURS, listQuantity } from '../src/shared/stock'
import { harness, resetDb, testEnv, type Harness } from './helpers'
import { member } from './member'

beforeEach(resetDb)

const DB = () => testEnv().DB
const count = async (sql: string, ...binds: unknown[]) =>
	(await DB().prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0

async function household(h: Harness, sub: string) {
	const m = await member(h, sub)
	const add = (lines: { itemId: string; quantity: number }[]) => m.send('POST', '/api/shopping', { lines })
	const list = async () => {
		const res = await m.send('GET', '/api/shopping')
		expect(res.status).toBe(200)
		return shoppingResponseSchema.parse(await res.json())
	}
	const entryOf = async (itemId: string): Promise<ShoppingEntryDto> => {
		const found = (await list()).entries.find((entry) => entry.itemId === itemId)
		if (!found) throw new Error('no entry')
		return found
	}
	const check = (entryId: string, quantity: number, expiresOn: string | null, requestId: string = crypto.randomUUID()) =>
		m.send('POST', `/api/shopping/${entryId}/check`, { requestId, quantity, expiresOn })
	const restock = (itemId: string, quantity: number) =>
		m.send('POST', '/api/stock/restock', { requestId: crypto.randomUUID(), itemId, quantity, expiresOn: null })
	const home = async () => homeResponseSchema.parse(await (await m.send('GET', '/api/home')).json())
	const detail = async (itemId: string) =>
		itemDetailResponseSchema.parse(await (await m.send('GET', `/api/items/${itemId}`)).json())
	return { ...m, add, list, entryOf, check, restock, home, detail }
}

describe('listQuantity', () => {
	it('fills up to the minimum and never goes below 1', () => {
		expect(listQuantity(0, 3)).toBe(3)
		expect(listQuantity(1, 3)).toBe(2)
		expect(listQuantity(3, 3)).toBe(1)
		expect(listQuantity(9, 3)).toBe(1)
		expect(listQuantity(0, null)).toBe(1)
		expect(listQuantity(5, null)).toBe(1)
	})
})

describe('groupByStore', () => {
	const store = (name: string, sortOrder: number) =>
		({ id: crypto.randomUUID(), name, sortOrder }) as never as StoreDto
	const entry = (name: string, storeId: string | null) => ({ id: crypto.randomUUID(), name, storeId }) as never as ShoppingEntryDto

	it('groups by store in store order and puts store-less entries last under 店未設定', () => {
		const a = store('スーパーA', 0)
		const b = store('ドラッグストアB', 1)
		const groups = groupByStore([entry('単3電池', null), entry('石けん', b.id), entry('卵', a.id), entry('玉ねぎ', a.id)], [a, b])
		expect(groups.map((g) => [g.name, g.storeId, g.entries.map((e) => e.name)])).toEqual([
			['スーパーA', a.id, ['卵', '玉ねぎ']],
			['ドラッグストアB', b.id, ['石けん']],
			['店未設定', null, ['単3電池']],
		])
	})

	it('keeps stores without entries and shows 店未設定 last even when empty', () => {
		const a = store('スーパーA', 0)
		expect(groupByStore([entry('電池', null)], [a]).map((g) => [g.name, g.entries.length])).toEqual([
			['スーパーA', 0],
			['店未設定', 1],
		])
		expect(groupByStore([], [a]).map((g) => g.name)).toEqual(['スーパーA', '店未設定'])
	})

	it('has no groups when there are no stores and no entries', () => {
		expect(groupByStore([], [])).toEqual([])
	})
})

describe('boughtLabel', () => {
	it('reads MM/DD 購入済・name with the date in Asia/Tokyo', () => {
		expect(boughtLabel('2026-12-03T14:59:59.000Z' as never, 'alice')).toBe('12/03 購入済・alice')
		expect(boughtLabel('2026-12-03T15:00:00.000Z' as never, 'alice')).toBe('12/04 購入済・alice')
		expect(boughtLabel('2026-12-31T15:00:00.000Z' as never, null)).toBe('01/01 購入済')
	})
})

describe('POST /api/shopping', () => {
	it('adds one entry per item and stays at one when added twice (I7)', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵', minQuantity: 2 })
		expect((await a.add([{ itemId: eggs.id, quantity: 2 }])).status).toBe(200)
		const again = await a.add([{ itemId: eggs.id, quantity: 5 }])
		expect(again.status).toBe(200)
		expect(await count('SELECT COUNT(*) AS n FROM shopping_list_entry')).toBe(1)
		expect((await a.entryOf(eggs.id)).quantity).toBe(2)
		expect((await a.home()).low.find((row) => row.itemId === eggs.id)?.onList).toBe(true)
		expect((await a.detail(eggs.id)).onList).toBe(true)
	})

	it('shows onList false for an item that is not on the list', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵', minQuantity: 2 })
		expect((await a.home()).low.find((row) => row.itemId === eggs.id)?.onList).toBe(false)
		expect((await a.detail(eggs.id)).onList).toBe(false)
	})

	it('two concurrent adds of the same item make one entry', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		const results = await Promise.all([1, 2, 3, 4].map(() => a.add([{ itemId: eggs.id, quantity: 1 }])))
		expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200])
		expect(await count('SELECT COUNT(*) AS n FROM shopping_list_entry')).toBe(1)
	})

	it('writes nothing when any item is unknown, archived or in another household', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const eggs = await a.item({ name: '卵' })
		const gone = await a.item({ name: '古い' })
		await a.send('DELETE', `/api/items/${gone.id}`)
		const theirs = await b.item({ name: '塩' })
		for (const bad of [crypto.randomUUID(), gone.id, theirs.id]) {
			const res = await a.add([
				{ itemId: eggs.id, quantity: 1 },
				{ itemId: bad, quantity: 1 },
			])
			expect(res.status).toBe(404)
			expect(shoppingErrorSchema.parse(await res.json())).toEqual({ error: 'itemNotFound' })
		}
		expect(await count('SELECT COUNT(*) AS n FROM shopping_list_entry')).toBe(0)
	})

	it.each([
		['no lines', { lines: [] }],
		['quantity 0', { lines: [{ itemId: crypto.randomUUID(), quantity: 0 }] }],
		['quantity 1000', { lines: [{ itemId: crypto.randomUUID(), quantity: 1000 }] }],
		['non-uuid item', { lines: [{ itemId: 'x', quantity: 1 }] }],
		['not an object', 'nope'],
	])('rejects %s with 400', async (_, body) => {
		const a = await household(harness(), 'alice')
		expect((await a.send('POST', '/api/shopping', body)).status).toBe(400)
	})

	it('rejects the same item twice in one request with 400', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		const res = await a.add([
			{ itemId: eggs.id, quantity: 1 },
			{ itemId: eggs.id, quantity: 2 },
		])
		expect(res.status).toBe(400)
	})

	it('adds many items in one request', async () => {
		const a = await household(harness(), 'alice')
		const items = await Promise.all([1, 2, 3].map((n) => a.item({ name: `品${n}` })))
		await a.add(items.map((item) => ({ itemId: item.id, quantity: 1 })))
		expect(await count('SELECT COUNT(*) AS n FROM shopping_list_entry')).toBe(3)
	})
})

describe('GET /api/shopping', () => {
	it('returns usual store ids, null for store-less items, and the stores in order', async () => {
		const a = await household(harness(), 'alice')
		const superA = await a.store('スーパーA')
		const drug = await a.store('ドラッグストアB')
		const eggs = await a.item({ name: '卵', unit: 'パック', usualStoreId: superA.id, minQuantity: 2 })
		const soap = await a.item({ name: '石けん', usualStoreId: drug.id })
		const battery = await a.item({ name: '単3電池' })
		await a.restock(eggs.id, 1)
		await a.add([
			{ itemId: eggs.id, quantity: 1 },
			{ itemId: soap.id, quantity: 1 },
			{ itemId: battery.id, quantity: 4 },
		])
		const { entries, stores } = await a.list()
		expect(stores.map((s) => s.name)).toEqual(['スーパーA', 'ドラッグストアB'])
		const by = Object.fromEntries(entries.map((e) => [e.name, e]))
		expect(by['卵']).toMatchObject({ storeId: superA.id, quantity: 1, itemQuantity: 1, minQuantity: 2, unit: 'パック', state: 'open', boughtAt: null })
		expect(by['石けん']?.storeId).toBe(drug.id)
		expect(by['単3電池']).toMatchObject({ storeId: null, quantity: 4, itemQuantity: 0, minQuantity: null })
	})

	it('hides entries of archived items', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		await a.send('DELETE', `/api/items/${eggs.id}`)
		expect((await a.list()).entries).toEqual([])
	})

	it('keeps a bought entry for 24 hours, including the boundary, and then drops it', async () => {
		let now = new Date('2026-12-03T03:00:00Z')
		const a = await household(harness({ now: () => now }), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		const boughtAt = now
		expect((await a.check(entry.id, 1, null)).status).toBe(200)
		expect(await a.list()).toMatchObject({ entries: [{ id: entry.id, state: 'bought', boughtAt: now.toISOString() }] })
		const at = (ms: number) => {
			now = new Date(boughtAt.getTime() + ms)
		}
		at((BOUGHT_VISIBLE_HOURS - 1) * 3600_000)
		expect((await a.list()).entries).toHaveLength(1)
		at(BOUGHT_VISIBLE_HOURS * 3600_000)
		expect((await a.list()).entries).toHaveLength(1)
		at(BOUGHT_VISIBLE_HOURS * 3600_000 + 1)
		expect((await a.list()).entries).toEqual([])
		expect(BOUGHT_VISIBLE_HOURS).toBe(24)
		expect(await count('SELECT COUNT(*) AS n FROM shopping_list_entry')).toBe(1)
	})

	it('names the member who checked the entry and gives null for open entries', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const eggs = await a.item({ name: '卵' })
		const milk = await a.item({ name: '牛乳' })
		await a.add([
			{ itemId: eggs.id, quantity: 1 },
			{ itemId: milk.id, quantity: 1 },
		])
		expect((await a.check((await a.entryOf(eggs.id)).id, 1, null)).status).toBe(200)
		const { entries } = await a.list()
		expect(entries.map((e) => [e.name, e.state, e.boughtBy])).toEqual([
			['牛乳', 'open', null],
			['卵', 'bought', 'alice'],
		])
	})

	it('names the user who restocked by hand when that marked the entry bought', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		await a.restock(eggs.id, 1)
		expect((await a.entryOf(eggs.id)).boughtBy).toBe('alice')
	})

	it('lists the item again as a new open entry after it was bought', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		await a.check((await a.entryOf(eggs.id)).id, 1, null)
		await a.add([{ itemId: eggs.id, quantity: 3 }])
		const { entries } = await a.list()
		expect(entries.map((e) => [e.state, e.quantity])).toEqual([
			['open', 3],
			['bought', 1],
		])
	})
})

describe('PUT /api/items/:id/store', () => {
	const put = (m: Awaited<ReturnType<typeof household>>, itemId: string, body: unknown) =>
		m.send('PUT', `/api/items/${itemId}/store`, body)

	it('changes only the usual store and moves the shopping row with it', async () => {
		const a = await household(harness(), 'alice')
		const superA = await a.store('スーパーA')
		const drug = await a.store('ドラッグストアB')
		const eggs = await a.item({ name: '卵', unit: 'パック', usualStoreId: superA.id, minQuantity: 2 })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const res = await put(a, eggs.id, { usualStoreId: drug.id })
		expect(res.status).toBe(200)
		expect(itemSchema.parse(await res.json())).toEqual({ ...eggs, usualStoreId: drug.id })
		expect((await a.entryOf(eggs.id)).storeId).toBe(drug.id)
	})

	it('accepts null to clear the store', async () => {
		const a = await household(harness(), 'alice')
		const superA = await a.store('スーパーA')
		const eggs = await a.item({ name: '卵', usualStoreId: superA.id })
		const res = await put(a, eggs.id, { usualStoreId: null })
		expect(res.status).toBe(200)
		expect(itemSchema.parse(await res.json()).usualStoreId).toBeNull()
	})

	it('404s storeNotFound for a store of another household and changes nothing', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const superA = await a.store('スーパーA')
		const theirs = await b.store('他の店')
		const eggs = await a.item({ name: '卵', usualStoreId: superA.id })
		for (const storeId of [theirs.id, crypto.randomUUID()]) {
			const res = await put(a, eggs.id, { usualStoreId: storeId })
			expect(res.status).toBe(404)
			expect(await res.json()).toEqual({ error: 'storeNotFound' })
		}
		expect((await a.detail(eggs.id)).item.usualStoreId).toBe(superA.id)
	})

	it('404s for an archived, unknown or other household item', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const superA = await a.store('スーパーA')
		const gone = await a.item({ name: '古い' })
		await a.send('DELETE', `/api/items/${gone.id}`)
		const theirs = await b.item({ name: '塩' })
		for (const id of [gone.id, crypto.randomUUID(), theirs.id, 'nope']) {
			const res = await put(a, id, { usualStoreId: superA.id })
			expect(res.status).toBe(404)
		}
		expect((await b.inventory()).items[0]?.usualStoreId).toBeNull()
	})

	it.each([
		['missing store', {}],
		['non-uuid store', { usualStoreId: 'x' }],
		['not an object', 'nope'],
	])('rejects %s with 400', async (_, body) => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		expect((await put(a, eggs.id, body)).status).toBe(400)
	})
})

describe('DELETE /api/shopping/:id', () => {
	it('removes an open entry, and a bought one, and 404s when it is gone', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		const milk = await a.item({ name: '牛乳' })
		await a.add([
			{ itemId: eggs.id, quantity: 1 },
			{ itemId: milk.id, quantity: 1 },
		])
		const open = await a.entryOf(eggs.id)
		const bought = await a.entryOf(milk.id)
		await a.check(bought.id, 1, null)
		expect((await a.send('DELETE', `/api/shopping/${open.id}`)).status).toBe(204)
		expect((await a.send('DELETE', `/api/shopping/${bought.id}`)).status).toBe(204)
		const again = await a.send('DELETE', `/api/shopping/${open.id}`)
		expect(again.status).toBe(404)
		expect(shoppingErrorSchema.parse(await again.json())).toEqual({ error: 'entryNotFound' })
		expect((await a.send('DELETE', '/api/shopping/not-a-uuid')).status).toBe(404)
		expect(await count('SELECT COUNT(*) AS n FROM shopping_list_entry')).toBe(0)
	})

	it('cannot remove another household entry', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		expect((await b.send('DELETE', `/api/shopping/${entry.id}`)).status).toBe(404)
		expect(await count('SELECT COUNT(*) AS n FROM shopping_list_entry')).toBe(1)
	})
})

describe('POST /api/shopping/:id/check', () => {
	it('adds a lot, writes a shopping event and marks the entry bought in one go', async () => {
		const a = await household(harness({ now: () => new Date('2026-12-03T03:00:00Z') }), 'alice')
		const eggs = await a.item({ name: '卵', unit: 'パック' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		const res = await a.check(entry.id, 2, '2026-12-10')
		expect(res.status).toBe(200)
		expect(stockResponseSchema.parse(await res.json()).items).toEqual([{ itemId: eggs.id, quantity: 2 }])

		const event = await DB().prepare('SELECT id, source FROM stock_event').first<{ id: string; source: string }>()
		expect(event?.source).toBe('shopping')
		const lines = await DB().prepare('SELECT delta, reason FROM stock_event_line WHERE event_id = ?').bind(event?.id).all()
		expect(lines.results).toEqual([{ delta: 2, reason: 'restock' }])
		const row = await DB()
			.prepare('SELECT state, bought_at, event_id FROM shopping_list_entry WHERE id = ?')
			.bind(entry.id)
			.first()
		expect(row).toEqual({ state: 'bought', bought_at: '2026-12-03T03:00:00.000Z', event_id: event?.id })
		const detail = await a.detail(eggs.id)
		expect(detail.lots.map((l) => [l.remaining, l.expiresOn])).toEqual([[2, '2026-12-10']])
		expect(detail.onList).toBe(false)
		const ledger = await DB()
			.prepare('SELECT (SELECT SUM(remaining) FROM lot) AS remaining, (SELECT SUM(delta) FROM stock_event_line) AS delta')
			.first()
		expect(ledger).toEqual({ remaining: 2, delta: 2 })
	})

	it('applies a repeated requestId once', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		const requestId = crypto.randomUUID()
		const first = await a.check(entry.id, 2, null, requestId)
		const second = await a.check(entry.id, 2, null, requestId)
		expect(first.status).toBe(200)
		expect(second.status).toBe(200)
		expect(stockResponseSchema.parse(await second.json()).items).toEqual([{ itemId: eggs.id, quantity: 2 }])
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(1)
		expect(await count('SELECT COUNT(*) AS n FROM lot')).toBe(1)
	})

	it('answers alreadyBought to a second request with another requestId and restocks once', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		expect((await a.check(entry.id, 2, null)).status).toBe(200)
		const second = await a.check(entry.id, 2, null)
		expect(second.status).toBe(409)
		expect(shoppingErrorSchema.parse(await second.json())).toEqual({ error: 'alreadyBought' })
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(1)
		expect((await a.detail(eggs.id)).quantity).toBe(2)
	})

	it('restocks exactly once when different requests press at the same time', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		const results = await Promise.all([1, 2, 3, 4, 5].map(() => a.check(entry.id, 2, null)))
		const statuses = results.map((r) => r.status).sort()
		expect(statuses).toEqual([200, 409, 409, 409, 409])
		for (const res of results.filter((r) => r.status === 409)) {
			expect(shoppingErrorSchema.parse(await res.json())).toEqual({ error: 'alreadyBought' })
		}
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(1)
		expect(await count('SELECT COUNT(*) AS n FROM lot')).toBe(1)
		expect((await a.detail(eggs.id)).quantity).toBe(2)
	})

	it('returns alreadyBought after a manual restock marked the entry bought', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		await a.restock(eggs.id, 1)
		expect((await a.entryOf(eggs.id)).state).toBe('bought')
		expect((await a.check(entry.id, 1, null)).status).toBe(409)
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(1)
	})

	it('404s for an unknown, removed or other household entry and changes nothing', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		for (const id of [crypto.randomUUID(), 'nope']) {
			const res = await a.check(id, 1, null)
			expect(res.status).toBe(404)
			expect(shoppingErrorSchema.parse(await res.json())).toEqual({ error: 'entryNotFound' })
		}
		expect((await b.check(entry.id, 1, null)).status).toBe(404)
		await a.send('DELETE', `/api/shopping/${entry.id}`)
		expect((await a.check(entry.id, 1, null)).status).toBe(404)
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(0)
		expect(await count('SELECT COUNT(*) AS n FROM lot')).toBe(0)
	})

	it('404s when the item was archived since it was listed', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		await a.send('DELETE', `/api/items/${eggs.id}`)
		expect((await a.check(entry.id, 1, null)).status).toBe(404)
		expect(await count('SELECT COUNT(*) AS n FROM lot')).toBe(0)
	})

	it.each([
		['quantity 0', { quantity: 0 }],
		['quantity 1000', { quantity: 1000 }],
		['bad date', { expiresOn: '2026-13-40' }],
		['bad request id', { requestId: 'nope' }],
	])('rejects %s with 400', async (_, patch) => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵' })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		const entry = await a.entryOf(eggs.id)
		const body = { requestId: crypto.randomUUID(), quantity: 1, expiresOn: null, ...patch }
		expect((await a.send('POST', `/api/shopping/${entry.id}/check`, body)).status).toBe(400)
	})
})

describe('restock marks the open entry bought', () => {
	it('flips the entry on a manual restock and records the event', async () => {
		const a = await household(harness(), 'alice')
		const eggs = await a.item({ name: '卵', minQuantity: 2 })
		await a.add([{ itemId: eggs.id, quantity: 1 }])
		expect((await a.restock(eggs.id, 1)).status).toBe(200)
		const row = await DB().prepare('SELECT state, event_id FROM shopping_list_entry').first<{ state: string; event_id: string }>()
		const event = await DB().prepare('SELECT id FROM stock_event').first<{ id: string }>()
		expect(row).toEqual({ state: 'bought', event_id: event?.id })
		expect((await a.home()).low.find((r) => r.itemId === eggs.id)?.onList).toBe(false)
	})

	it('leaves other items and other households entries open', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const eggs = await a.item({ name: '卵' })
		const milk = await a.item({ name: '牛乳' })
		const theirs = await b.item({ name: '卵' })
		await a.add([
			{ itemId: eggs.id, quantity: 1 },
			{ itemId: milk.id, quantity: 1 },
		])
		await b.add([{ itemId: theirs.id, quantity: 1 }])
		await a.restock(eggs.id, 1)
		expect(await count("SELECT COUNT(*) AS n FROM shopping_list_entry WHERE state = 'open'")).toBe(2)
	})
})
