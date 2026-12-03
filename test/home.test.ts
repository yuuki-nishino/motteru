import { beforeEach, describe, expect, it } from 'vitest'
import { type HomeResponse, homeResponseSchema } from '../src/shared/api'
import type { LocalDate } from '../src/shared/ids'
import { MAX_HOME_EXPIRING, addDays, daysLeft, nearExpiryCutoff, todayInTokyo } from '../src/shared/stock'
import { harness, resetDb, testEnv } from './helpers'
import { member } from './member'

beforeEach(resetDb)

const date = (value: string) => value as LocalDate
const TOKYO_0030 = new Date('2026-12-02T15:30:00Z')
const TOKYO_2330 = new Date('2026-12-03T14:30:00Z')

describe('near-expiry decision', () => {
	it('decides today in Tokyo at 00:30 and 23:30', () => {
		expect(todayInTokyo(TOKYO_0030)).toBe('2026-12-03')
		expect(todayInTokyo(TOKYO_2330)).toBe('2026-12-03')
		expect(nearExpiryCutoff(todayInTokyo(TOKYO_0030))).toBe('2026-12-06')
		expect(nearExpiryCutoff(todayInTokyo(TOKYO_2330))).toBe('2026-12-06')
		expect(daysLeft(date('2026-12-04'), todayInTokyo(TOKYO_0030))).toBe(1)
		expect(daysLeft(date('2026-12-04'), todayInTokyo(TOKYO_2330))).toBe(1)
		expect(daysLeft(date('2026-12-02'), todayInTokyo(TOKYO_2330))).toBe(-1)
	})

	it('crosses month and year boundaries', () => {
		expect(nearExpiryCutoff(date('2026-11-29'))).toBe('2026-12-02')
		expect(nearExpiryCutoff(date('2026-12-30'))).toBe('2027-01-02')
		expect(nearExpiryCutoff(date('2028-02-27'))).toBe('2028-03-01')
		expect(addDays(date('2026-03-01'), -1)).toBe('2026-02-28')
		expect(daysLeft(date('2027-01-01'), date('2026-12-31'))).toBe(1)
		expect(daysLeft(date('2026-12-31'), date('2027-01-01'))).toBe(-1)
		expect(daysLeft(date('2026-12-03'), date('2026-12-03'))).toBe(0)
	})
})

async function home(now: Date, sub = 'alice') {
	const a = await member(harness({ now: () => now }), sub)
	const restock = (itemId: string, quantity: number, expiresOn: string | null) =>
		a.send('POST', '/api/stock/restock', { requestId: crypto.randomUUID(), itemId, quantity, expiresOn })
	const consumeAll = (itemId: string) =>
		a.send('POST', '/api/stock/consume', { requestId: crypto.randomUUID(), lines: [{ itemId, all: true }] })
	const read = async (): Promise<HomeResponse> => {
		const res = await a.send('GET', '/api/home')
		expect(res.status).toBe(200)
		return homeResponseSchema.parse(await res.json())
	}
	return { ...a, restock, consumeAll, read }
}

describe('GET /api/home', () => {
	it('lists lots expiring within 3 days, nearest first, and leaves out the rest', async () => {
		const a = await home(TOKYO_2330)
		const tofu = await a.item({ name: '絹豆腐', unit: 'パック' })
		const milk = await a.item({ name: '牛乳', unit: '本' })
		const eggs = await a.item({ name: '卵' })
		const rice = await a.item({ name: '米' })
		const salt = await a.item({ name: '塩' })
		const gone = await a.item({ name: '空' })
		await a.restock(tofu.id, 1, '2026-12-04')
		await a.restock(milk.id, 1, '2026-12-02')
		await a.restock(milk.id, 1, '2026-12-06')
		await a.restock(eggs.id, 1, '2026-12-07')
		await a.restock(rice.id, 3, null)
		await a.restock(salt.id, 2, '2026-12-03')
		await a.restock(gone.id, 1, '2026-12-04')
		await a.consumeAll(gone.id)

		const { today, expiring } = await a.read()
		expect(today).toBe('2026-12-03')
		expect(expiring.map((row) => [row.name, row.expiresOn, row.daysLeft, row.remaining, row.itemQuantity])).toEqual([
			['牛乳', '2026-12-02', -1, 1, 2],
			['塩', '2026-12-03', 0, 2, 2],
			['絹豆腐', '2026-12-04', 1, 1, 1],
			['牛乳', '2026-12-06', 3, 1, 2],
		])
		expect(expiring[0]?.unit).toBe('本')
	})

	it('keeps the same boundary at 00:30 and 23:30 on one Tokyo day', async () => {
		for (const now of [TOKYO_0030, TOKYO_2330]) {
			await resetDb()
			const a = await home(now)
			const tofu = await a.item({ name: '絹豆腐' })
			await a.restock(tofu.id, 1, '2026-12-06')
			const edge = await a.item({ name: '四日後' })
			await a.restock(edge.id, 1, '2026-12-07')
			const { today, expiring } = await a.read()
			expect(today).toBe('2026-12-03')
			expect(expiring.map((row) => row.name)).toEqual(['絹豆腐'])
		}
	})

	it('breaks ties by item name and caps the list at 50 rows', async () => {
		const a = await home(TOKYO_2330)
		const b = await a.item({ name: 'b' })
		const c = await a.item({ name: 'c' })
		await a.restock(c.id, 1, '2026-12-04')
		await a.restock(b.id, 1, '2026-12-04')
		expect((await a.read()).expiring.map((row) => row.name)).toEqual(['b', 'c'])

		const household = (await testEnv().DB.prepare('SELECT household_id AS id FROM item WHERE id = ?').bind(b.id).first<{ id: string }>())?.id
		const statements = Array.from({ length: MAX_HOME_EXPIRING + 5 }, () =>
			testEnv()
				.DB.prepare(
					"INSERT INTO lot (id, household_id, item_id, initial_quantity, remaining, expires_on, purchased_on, created_at) VALUES (?, ?, ?, 1, 1, '2026-12-05', '2026-12-01', '2026-12-01T00:00:00.000Z')",
				)
				.bind(crypto.randomUUID(), household, b.id),
		)
		await testEnv().DB.batch(statements)
		const { expiring } = await a.read()
		expect(expiring).toHaveLength(MAX_HOME_EXPIRING)
		expect(expiring.slice(0, 2).map((row) => row.expiresOn)).toEqual(['2026-12-04', '2026-12-04'])
	})

	it('lists essentials below their minimum, including ones with no lots, worst first', async () => {
		const a = await home(TOKYO_2330)
		const toilet = await a.item({ name: 'トイレットペーパー', unit: '袋', minQuantity: 2 })
		const eggs = await a.item({ name: '卵', unit: 'パック', minQuantity: 1 })
		const enough = await a.item({ name: '米', minQuantity: 2 })
		const exact = await a.item({ name: '塩', minQuantity: 2 })
		const plain = await a.item({ name: '醤油' })
		const archived = await a.item({ name: '古い', minQuantity: 3 })
		await a.restock(toilet.id, 1, null)
		await a.restock(enough.id, 3, null)
		await a.restock(exact.id, 1, null)
		await a.restock(exact.id, 1, null)
		await a.restock(plain.id, 1, null)
		await a.send('DELETE', `/api/items/${archived.id}`)

		const { low } = await a.read()
		expect(low.map((row) => [row.name, row.quantity, row.minQuantity, row.unit])).toEqual([
			['卵', 0, 1, 'パック'],
			['トイレットペーパー', 1, 2, '袋'],
		])
		expect(eggs.id).toBe(low[0]?.itemId)
	})

	it('drops archived items from both lists', async () => {
		const a = await home(TOKYO_2330)
		const milk = await a.item({ name: '牛乳', minQuantity: 2 })
		await a.restock(milk.id, 1, '2026-12-04')
		const before = await a.read()
		expect(before.expiring).toHaveLength(1)
		expect(before.low).toHaveLength(1)
		await a.send('DELETE', `/api/items/${milk.id}`)
		const after = await a.read()
		expect(after.expiring).toEqual([])
		expect(after.low).toEqual([])
	})

	it("never shows another household's rows", async () => {
		const h = harness({ now: () => TOKYO_2330 })
		const a = await member(h, 'alice')
		const b = await member(h, 'bob')
		const milk = await a.item({ name: '牛乳', minQuantity: 2 })
		await a.send('POST', '/api/stock/restock', { requestId: crypto.randomUUID(), itemId: milk.id, quantity: 1, expiresOn: '2026-12-04' })
		expect(homeResponseSchema.parse(await (await b.send('GET', '/api/home')).json())).toEqual({
			today: '2026-12-03',
			expiring: [],
			low: [],
		})
		expect(homeResponseSchema.parse(await (await a.send('GET', '/api/home')).json()).expiring).toHaveLength(1)
	})
})
