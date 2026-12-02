import { beforeEach, describe, expect, it } from 'vitest'
import {
	type ConsumeLine,
	type ItemDetailResponse,
	type StockError,
	type StockResponse,
	itemDetailResponseSchema,
	stockErrorSchema,
	stockResponseSchema,
} from '../src/shared/api'
import type { ItemId, LotId } from '../src/shared/ids'
import { consume } from '../src/server/commands/consume'
import { scopeFor } from '../src/server/auth/scope'
import { createDb } from '../src/server/db/client'
import { harness, resetDb, testEnv, type Harness } from './helpers'
import { member } from './member'

beforeEach(resetDb)

const DB = () => testEnv().DB

async function household(h: Harness, sub: string) {
	const m = await member(h, sub)
	const post = (path: string, body: unknown) => m.send('POST', path, body)
	const restock = async (itemId: string, quantity: number, expiresOn: string | null, extra: object = {}) =>
		post('/api/stock/restock', { requestId: crypto.randomUUID(), itemId, quantity, expiresOn, ...extra })
	const consumeLines = (lines: object[], requestId: string = crypto.randomUUID()) =>
		post('/api/stock/consume', { requestId, lines })
	const minus = (itemId: string, quantity = 1, requestId?: string) =>
		consumeLines([{ itemId, quantity }], requestId)
	const detail = async (itemId: string): Promise<ItemDetailResponse> => {
		const res = await m.send('GET', `/api/items/${itemId}`)
		expect(res.status).toBe(200)
		return itemDetailResponseSchema.parse(await res.json())
	}
	const adjust = (lotId: string, remaining: number, expiresOn: string | null, requestId = crypto.randomUUID()) =>
		m.send('PATCH', `/api/lots/${lotId}`, { requestId, remaining, expiresOn })
	return { ...m, restock, consumeLines, minus, detail, adjust }
}

const parse = async (res: Response): Promise<StockResponse> => stockResponseSchema.parse(await res.json())
const parseError = async (res: Response): Promise<StockError> => stockErrorSchema.parse(await res.json())

async function ledger(itemId: string) {
	const [lots, lines] = await DB().batch([
		DB().prepare('SELECT COALESCE(SUM(remaining), 0) AS n FROM lot WHERE item_id = ?').bind(itemId),
		DB().prepare('SELECT COALESCE(SUM(delta), 0) AS n FROM stock_event_line WHERE item_id = ?').bind(itemId),
	])
	return { remaining: (lots?.results[0] as { n: number }).n, delta: (lines?.results[0] as { n: number }).n }
}

const count = async (sql: string, ...binds: unknown[]) =>
	((await DB().prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0)

describe('restock', () => {
	it('adds a lot, dates the purchase in Tokyo and shows in the inventory', async () => {
		const a = await household(harness({ now: () => new Date('2026-12-01T15:30:00Z') }), 'alice')
		const milk = await a.item({ name: '牛乳', unit: '本' })
		const res = await a.restock(milk.id, 2, '2026-12-05')
		expect(res.status).toBe(200)
		expect((await parse(res)).items).toEqual([{ itemId: milk.id, quantity: 2 }])
		await a.restock(milk.id, 1, '2026-12-01')
		await a.restock(milk.id, 3, null)

		const detail = await a.detail(milk.id)
		expect(detail.quantity).toBe(6)
		expect(detail.nearestExpiresOn).toBe('2026-12-01')
		expect(detail.lots.map((l) => [l.expiresOn, l.remaining, l.purchasedOn])).toEqual([
			['2026-12-01', 1, '2026-12-02'],
			['2026-12-05', 2, '2026-12-02'],
			[null, 3, '2026-12-02'],
		])
		const row = (await a.inventory()).items.find((i) => i.id === milk.id)
		expect(row).toMatchObject({ quantity: 6, nearestExpiresOn: '2026-12-01' })
	})

	it('keeps an explicit purchasedOn', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 1, null, { purchasedOn: '2026-11-20' })
		expect((await a.detail(milk.id)).lots[0]?.purchasedOn).toBe('2026-11-20')
	})

	it('404s for an unknown, archived or other household item and changes nothing', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const milk = await a.item({ name: '牛乳' })
		const archived = await a.item({ name: '古い' })
		await a.send('DELETE', `/api/items/${archived.id}`)

		for (const id of [milk.id, archived.id, crypto.randomUUID()]) {
			const res = await b.restock(id, 1, null)
			expect(res.status).toBe(404)
			expect(await parseError(res)).toEqual({ error: 'itemNotFound' })
		}
		expect((await a.restock(archived.id, 1, null)).status).toBe(404)
		expect(await count('SELECT COUNT(*) AS n FROM lot')).toBe(0)
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(0)
	})

	it.each([
		['quantity 0', { quantity: 0 }],
		['quantity 1000', { quantity: 1000 }],
		['fractional quantity', { quantity: 1.5 }],
		['bad date', { expiresOn: '2026-13-40' }],
		['bad request id', { requestId: 'nope' }],
	])('rejects %s with 400', async (_, patch) => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		const body = { requestId: crypto.randomUUID(), itemId: milk.id, quantity: 1, expiresOn: null, ...patch }
		expect((await a.send('POST', '/api/stock/restock', body)).status).toBe(400)
	})

	it('applies a repeated requestId once', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		const requestId = crypto.randomUUID()
		const first = await a.restock(milk.id, 2, null, { requestId })
		const second = await a.restock(milk.id, 2, null, { requestId })
		expect(first.status).toBe(200)
		expect(second.status).toBe(200)
		expect((await parse(second)).items).toEqual([{ itemId: milk.id, quantity: 2 }])
		expect((await a.detail(milk.id)).quantity).toBe(2)
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(1)
		expect(await ledger(milk.id)).toEqual({ remaining: 2, delta: 2 })
	})
})

describe('consume', () => {
	it('takes from the lot that expires first, across lots, and returns the new total', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 2, '2026-12-05')
		await a.restock(milk.id, 1, '2026-12-01')
		await a.restock(milk.id, 4, null)

		expect((await parse(await a.minus(milk.id, 1))).items).toEqual([{ itemId: milk.id, quantity: 6 }])
		let detail = await a.detail(milk.id)
		expect(detail.lots.map((l) => [l.expiresOn, l.remaining])).toEqual([
			['2026-12-05', 2],
			[null, 4],
		])

		await a.minus(milk.id, 3)
		detail = await a.detail(milk.id)
		expect(detail.lots.map((l) => [l.expiresOn, l.remaining, l.initialQuantity])).toEqual([[null, 3, 4]])
		expect(detail.quantity).toBe(3)
		expect(await ledger(milk.id)).toEqual({ remaining: 3, delta: 3 })
	})

	it('refuses to go below zero with insufficient_stock and the available count', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		const empty = await a.minus(milk.id, 1)
		expect(empty.status).toBe(409)
		expect(await parseError(empty)).toEqual({ error: 'insufficient_stock', itemId: milk.id, available: 0 })

		await a.restock(milk.id, 2, null)
		const tooMany = await a.minus(milk.id, 3)
		expect(await parseError(tooMany)).toEqual({ error: 'insufficient_stock', itemId: milk.id, available: 2 })
		expect((await a.detail(milk.id)).quantity).toBe(2)
		expect(await count('SELECT COUNT(*) AS n FROM stock_event WHERE source = ?', 'manual')).toBe(1)
	})

	it('rejects the whole request when one line is short and names that item', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		const egg = await a.item({ name: '卵' })
		await a.restock(milk.id, 5, null)
		await a.restock(egg.id, 1, null)
		const res = await a.consumeLines([
			{ itemId: milk.id, quantity: 2 },
			{ itemId: egg.id, quantity: 2 },
		])
		expect(res.status).toBe(409)
		expect(await parseError(res)).toEqual({ error: 'insufficient_stock', itemId: egg.id, available: 1 })
		expect((await a.detail(milk.id)).quantity).toBe(5)
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(2)
	})

	it('writes one event for several items and keeps each ledger balanced', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		const egg = await a.item({ name: '卵' })
		await a.restock(milk.id, 5, '2026-12-03')
		await a.restock(milk.id, 5, '2026-12-09')
		await a.restock(egg.id, 6, null)
		const before = await count('SELECT COUNT(*) AS n FROM stock_event')
		const res = await a.consumeLines([
			{ itemId: milk.id, quantity: 7 },
			{ itemId: egg.id, all: true },
		])
		expect((await parse(res)).items).toEqual([
			{ itemId: milk.id, quantity: 3 },
			{ itemId: egg.id, quantity: 0 },
		])
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(before + 1)
		expect(await count('SELECT COUNT(*) AS n FROM stock_event_line WHERE reason = ?', 'consume')).toBe(3)
		expect(await ledger(milk.id)).toEqual({ remaining: 3, delta: 3 })
		expect(await ledger(egg.id)).toEqual({ remaining: 0, delta: 0 })
	})

	it('all:true on an item with no stock succeeds without writing an event', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		const res = await a.consumeLines([{ itemId: milk.id, all: true }])
		expect(res.status).toBe(200)
		expect((await parse(res)).items).toEqual([{ itemId: milk.id, quantity: 0 }])
		expect(await count('SELECT COUNT(*) AS n FROM stock_event')).toBe(0)
	})

	it('applies a repeated requestId once and answers with the current quantity', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 5, null)
		const requestId = crypto.randomUUID()
		const first = await a.minus(milk.id, 2, requestId)
		const second = await a.minus(milk.id, 2, requestId)
		expect((await parse(first)).items).toEqual([{ itemId: milk.id, quantity: 3 }])
		expect(second.status).toBe(200)
		expect((await parse(second)).items).toEqual([{ itemId: milk.id, quantity: 3 }])
		expect(await ledger(milk.id)).toEqual({ remaining: 3, delta: 3 })
	})

	it('answers a repeated requestId with the current quantity even when that amount is no longer in stock', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 2, null)
		const requestId = crypto.randomUUID()
		expect((await a.minus(milk.id, 2, requestId)).status).toBe(200)
		const second = await a.minus(milk.id, 2, requestId)
		expect(second.status).toBe(200)
		expect((await parse(second)).items).toEqual([{ itemId: milk.id, quantity: 0 }])
		expect(await ledger(milk.id)).toEqual({ remaining: 0, delta: 0 })
	})

	it('answers a repeated requestId as a duplicate after the item was archived', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 3, null)
		const requestId = crypto.randomUUID()
		expect((await a.minus(milk.id, 1, requestId)).status).toBe(200)
		await a.send('DELETE', `/api/items/${milk.id}`)
		expect((await a.minus(milk.id, 1, requestId)).status).toBe(200)
	})

	it('404s for items of another household or archived ones, before looking at stock', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 5, null)
		const res = await b.minus(milk.id, 1)
		expect(res.status).toBe(404)
		expect(await parseError(res)).toEqual({ error: 'itemNotFound' })
		await a.send('DELETE', `/api/items/${milk.id}`)
		expect((await a.minus(milk.id, 1)).status).toBe(404)
		expect((await a.consumeLines([{ itemId: milk.id, all: true }])).status).toBe(404)
	})

	it.each<[string, () => object[]]>([
		['no lines', () => []],
		['the same item twice', () => [{ itemId: ID, quantity: 1 }, { itemId: ID, all: true }]],
		['quantity 0', () => [{ itemId: ID, quantity: 0 }]],
		['both quantity and all', () => [{ itemId: ID, quantity: 1, all: true }]],
		['all:false', () => [{ itemId: ID, all: false }]],
		['101 lines', () => Array.from({ length: 101 }, () => ({ itemId: crypto.randomUUID(), quantity: 1 }))],
	])('rejects %s with 400', async (_, lines) => {
		const a = await household(harness(), 'alice')
		expect((await a.consumeLines(lines())).status).toBe(400)
	})
})

const ID = '00000000-0000-4000-8000-000000000001'

describe('concurrent consumption', () => {
	it('serves 12 simultaneous minuses on 12 one-unit lots without a spurious conflict', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		for (let day = 1; day <= 12; day++) await a.restock(milk.id, 1, `2026-12-${String(day).padStart(2, '0')}`)
		const results = await Promise.all(Array.from({ length: 12 }, () => a.minus(milk.id, 1)))
		expect(results.map((r) => r.status)).toEqual(Array(12).fill(200))
		expect(await ledger(milk.id)).toEqual({ remaining: 0, delta: 0 })
	})

	it('10 simultaneous minus on a stock of 5: exactly 5 succeed, 5 are insufficient, remaining stops at 0', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 5, '2026-12-05')

		const results = await Promise.all(Array.from({ length: 10 }, () => a.minus(milk.id, 1)))
		const statuses = results.map((r) => r.status)
		expect(statuses.filter((s) => s === 200)).toHaveLength(5)
		expect(statuses.filter((s) => s === 409)).toHaveLength(5)
		for (const res of results.filter((r) => r.status === 409)) {
			expect((await parseError(res)).error).toBe('insufficient_stock')
		}
		expect(await count('SELECT remaining AS n FROM lot WHERE item_id = ?', milk.id)).toBe(0)
		expect(await ledger(milk.id)).toEqual({ remaining: 0, delta: 0 })
	})

	it('repeats the 10-at-once race and never over- or under-sells', async () => {
		const a = await household(harness(), 'alice')
		for (let round = 0; round < 10; round++) {
			const milk = await a.item({ name: `牛乳${round}` })
			await a.restock(milk.id, 5, '2026-12-05')
			const results = await Promise.all(Array.from({ length: 10 }, () => a.minus(milk.id, 1)))
			expect(results.filter((r) => r.status === 200)).toHaveLength(5)
			expect(results.filter((r) => r.status === 409)).toHaveLength(5)
			expect(await ledger(milk.id)).toEqual({ remaining: 0, delta: 0 })
		}
	})

	it('keeps the ledger balanced when several lots are drained at once', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 3, '2026-12-01')
		await a.restock(milk.id, 3, '2026-12-02')
		await a.restock(milk.id, 3, '2026-12-03')
		const results = await Promise.all(Array.from({ length: 12 }, () => a.minus(milk.id, 2)))
		const ok = results.filter((r) => r.status === 200).length
		const other = await Promise.all(results.filter((r) => r.status !== 200).map(parseError))
		expect(other.every((e) => e.error === 'insufficient_stock' || e.error === 'conflict')).toBe(true)
		expect(ok).toBeLessThanOrEqual(4)
		expect(ok).toBeGreaterThanOrEqual(3)
		const state = await ledger(milk.id)
		expect(state.remaining).toBe(9 - ok * 2)
		expect(state.delta).toBe(state.remaining)
	})

	it('applies one request sent five times at once only once', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 10, null)
		const requestId = crypto.randomUUID()
		const results = await Promise.all(Array.from({ length: 5 }, () => a.minus(milk.id, 3, requestId)))
		expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
		expect((await a.detail(milk.id)).quantity).toBe(7)
		expect(await ledger(milk.id)).toEqual({ remaining: 7, delta: 7 })
	})

	it('answers conflict when the stock is there but every attempt loses the race', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const milk = await a.item({ name: '牛乳' })
		for (let day = 1; day <= 15; day++) await a.restock(milk.id, 1, `2026-12-${String(day).padStart(2, '0')}`)

		const rival = async () => {
			await DB()
				.prepare(
					'UPDATE lot SET remaining = 0 WHERE id = (SELECT id FROM lot WHERE item_id = ? AND remaining > 0 ORDER BY expires_on LIMIT 1)',
				)
				.bind(milk.id)
				.run()
		}
		const real = DB()
		const racing = new Proxy(real, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						if (statements.length > 2) await rival()
						return target.batch(statements)
					}
				}
				const value = Reflect.get(target, prop)
				return typeof value === 'function' ? value.bind(target) : value
			},
		})
		const principal = await real.prepare('SELECT household_id, user_id FROM membership LIMIT 1').first<{ household_id: string; user_id: string }>()
		const scope = scopeFor({
			user: { id: principal?.user_id as never, displayName: 'a' },
			household: { id: principal?.household_id as never, name: 'x', timeZone: 'Asia/Tokyo' },
		} as never)
		if (!scope) throw new Error('no scope')
		const result = await consume(
			createDb(racing),
			scope,
			{ requestId: crypto.randomUUID(), source: 'manual', lines: [{ itemId: milk.id as ItemId, amount: { quantity: 2 } }] },
			new Date(),
		)
		expect(result).toEqual({ kind: 'conflict' })
		expect(await count('SELECT COUNT(*) AS n FROM stock_event WHERE request_id IS NOT NULL')).toBe(15)
		expect((await ledger(milk.id)).remaining).toBe(2)
	})
})

describe('adjustLot', () => {
	it('ignores a replayed requestId after someone else changed the lot', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 5, '2026-12-05')
		const [lot] = (await a.detail(milk.id)).lots
		if (!lot) throw new Error('no lot')
		const countAndExpiry = crypto.randomUUID()
		await a.adjust(lot.id, 3, '2026-12-10', countAndExpiry)
		await a.adjust(lot.id, 3, '2026-12-20')
		expect((await a.adjust(lot.id, 3, '2026-12-10', countAndExpiry)).status).toBe(200)
		expect((await a.detail(milk.id)).lots[0]?.expiresOn).toBe('2026-12-20')
		const expiryOnly = crypto.randomUUID()
		await a.adjust(lot.id, 3, '2026-12-22', expiryOnly)
		await a.adjust(lot.id, 3, '2026-12-25')
		expect((await a.adjust(lot.id, 3, '2026-12-22', expiryOnly)).status).toBe(200)
		expect((await a.detail(milk.id)).lots[0]?.expiresOn).toBe('2026-12-25')
		expect(await ledger(milk.id)).toEqual({ remaining: 3, delta: 3 })
	})

	it('records the difference as an adjust line and answers with the item detail', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 4, '2026-12-05')
		const lot = (await a.detail(milk.id)).lots[0]
		if (!lot) throw new Error('no lot')

		const res = await a.adjust(lot.id, 1, '2026-12-07')
		expect(res.status).toBe(200)
		const detail = itemDetailResponseSchema.parse(await res.json())
		expect(detail.quantity).toBe(1)
		expect(detail.lots[0]).toMatchObject({ remaining: 1, expiresOn: '2026-12-07', initialQuantity: 4 })
		const line = await DB()
			.prepare("SELECT delta, reason FROM stock_event_line WHERE reason = 'adjust'")
			.first<{ delta: number; reason: string }>()
		expect(line).toEqual({ delta: -3, reason: 'adjust' })
		expect(await ledger(milk.id)).toEqual({ remaining: 1, delta: 1 })

		await a.adjust(lot.id, 6, '2026-12-07')
		expect(await ledger(milk.id)).toEqual({ remaining: 6, delta: 6 })
		await a.adjust(lot.id, 0, '2026-12-07')
		expect((await a.detail(milk.id)).lots).toEqual([])
		expect(await ledger(milk.id)).toEqual({ remaining: 0, delta: 0 })
	})

	it('changes only the expiry, recording the requestId but no ledger line, when the count is the same', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 2, '2026-12-05')
		const lot = (await a.detail(milk.id)).lots[0]
		if (!lot) throw new Error('no lot')
		const lines = await count('SELECT COUNT(*) AS n FROM stock_event_line')
		const res = await a.adjust(lot.id, 2, null)
		expect(itemDetailResponseSchema.parse(await res.json()).lots[0]?.expiresOn).toBeNull()
		expect(await count('SELECT COUNT(*) AS n FROM stock_event_line')).toBe(lines)
		expect(await ledger(milk.id)).toEqual({ remaining: 2, delta: 2 })
	})

	it('applies a repeated requestId once', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 4, null)
		const lot = (await a.detail(milk.id)).lots[0]
		if (!lot) throw new Error('no lot')
		const requestId = crypto.randomUUID()
		expect((await a.adjust(lot.id, 1, null, requestId)).status).toBe(200)
		expect((await a.adjust(lot.id, 1, null, requestId)).status).toBe(200)
		expect(await count('SELECT COUNT(*) AS n FROM stock_event_line WHERE reason = ?', 'adjust')).toBe(1)
		expect(await ledger(milk.id)).toEqual({ remaining: 1, delta: 1 })
	})

	it('settles concurrent adjusts to different counts with a balanced ledger', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 5, null)
		const lot = (await a.detail(milk.id)).lots[0]
		if (!lot) throw new Error('no lot')
		const results = await Promise.all([1, 2, 3, 4, 4, 5].map((n) => a.adjust(lot.id, n, null)))
		expect(results.every((r) => r.status === 200 || r.status === 409)).toBe(true)
		const state = await ledger(milk.id)
		expect(state.delta).toBe(state.remaining)
	})

	it('404s for a lot of another household, an unknown lot and an archived item', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 2, null)
		const lot = (await a.detail(milk.id)).lots[0]
		if (!lot) throw new Error('no lot')
		for (const id of [lot.id, crypto.randomUUID(), 'not-a-uuid']) {
			const res = await b.adjust(id, 0, null)
			expect(res.status).toBe(404)
		}
		expect((await parseError(await b.adjust(lot.id, 0, null))).error).toBe('lotNotFound')
		await a.send('DELETE', `/api/items/${milk.id}`)
		expect((await a.adjust(lot.id, 0, null)).status).toBe(404)
		expect(await ledger(milk.id)).toEqual({ remaining: 2, delta: 2 })
	})

	it('rejects a negative count with 400', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 2, null)
		const lot = (await a.detail(milk.id)).lots[0]
		expect((await a.adjust(lot?.id as LotId, -1, null)).status).toBe(400)
	})
})

describe('reads', () => {
	it('GET /api/items/:id is 404 for archived and other household items', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const milk = await a.item({ name: '牛乳' })
		expect((await b.send('GET', `/api/items/${milk.id}`)).status).toBe(404)
		await a.send('DELETE', `/api/items/${milk.id}`)
		expect((await a.send('GET', `/api/items/${milk.id}`)).status).toBe(404)
	})

	it('inventory counts sum(remaining) per item, ignores archived items and other households', async () => {
		const h = harness()
		const a = await household(h, 'alice')
		const b = await household(h, 'bob')
		const milk = await a.item({ name: '牛乳' })
		const egg = await a.item({ name: '卵' })
		const bread = await a.item({ name: 'パン' })
		const theirs = await b.item({ name: '牛乳' })
		await a.restock(milk.id, 2, '2026-12-09')
		await a.restock(milk.id, 3, '2026-12-04')
		await a.restock(egg.id, 6, null)
		await a.restock(bread.id, 1, '2026-12-02')
		await b.restock(theirs.id, 9, '2026-12-01')
		await a.send('DELETE', `/api/items/${bread.id}`)

		const rows = Object.fromEntries((await a.inventory()).items.map((i) => [i.name, i]))
		expect(rows['牛乳']).toMatchObject({ quantity: 5, nearestExpiresOn: '2026-12-04' })
		expect(rows['卵']).toMatchObject({ quantity: 6, nearestExpiresOn: null })
		expect(rows['パン']).toBeUndefined()
		expect(Object.keys(rows)).toHaveLength(2)
	})

	it('an item without lots has quantity 0 and no nearest expiry', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		await a.restock(milk.id, 1, '2026-12-02')
		await a.minus(milk.id, 1)
		expect((await a.inventory()).items[0]).toMatchObject({ quantity: 0, nearestExpiresOn: null })
		expect(await a.detail(milk.id)).toMatchObject({ quantity: 0, nearestExpiresOn: null, lots: [] })
	})
})

describe('schema', () => {
	it('the database refuses a negative remaining, a mismatched item on a line and a bad reason sign', async () => {
		const a = await household(harness(), 'alice')
		const milk = await a.item({ name: '牛乳' })
		const egg = await a.item({ name: '卵' })
		await a.restock(milk.id, 2, null)
		const lot = await DB().prepare('SELECT id, household_id FROM lot').first<{ id: string; household_id: string }>()
		const user = await DB().prepare('SELECT user_id FROM membership').first<{ user_id: string }>()
		const event = crypto.randomUUID()
		await DB()
			.prepare("INSERT INTO stock_event VALUES (?, ?, ?, 'r1', 'manual', 'now')")
			.bind(event, lot?.household_id, user?.user_id)
			.run()
		const line = (item: string, delta: number, reason: string) =>
			DB()
				.prepare('INSERT INTO stock_event_line VALUES (?, ?, ?, ?, ?, ?)')
				.bind(event, lot?.household_id, item, lot?.id, delta, reason)
				.run()
		await expect(DB().prepare('UPDATE lot SET remaining = -1').run()).rejects.toThrow(/CHECK constraint failed/)
		await expect(line(egg.id, -1, 'consume')).rejects.toThrow(/FOREIGN KEY/)
		await expect(line(milk.id, 1, 'consume')).rejects.toThrow(/CHECK constraint failed/)
		await expect(line(milk.id, 0, 'adjust')).rejects.toThrow(/CHECK constraint failed/)
		await expect(
			DB().prepare("INSERT INTO stock_event VALUES (?, ?, ?, 'r2', 'fax', 'now')").bind(crypto.randomUUID(), lot?.household_id, user?.user_id).run(),
		).rejects.toThrow(/CHECK constraint failed/)
	})
})
