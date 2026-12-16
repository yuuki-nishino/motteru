import { beforeEach, describe, expect, it } from 'vitest'
import { harness, resetDb, testEnv } from './helpers'
import { member } from './member'

beforeEach(resetDb)

const NOW = new Date('2026-12-03T14:30:00Z')
const MAX_ROWS_READ = 1500
const PRE_FIX_ROWS_READ: Record<string, number> = { D: 27005, A: 2561, B: 3103, C: 2004, F: 2004, G: 2353 }
const NEAR_WINDOW_DAYS = 3

type Shape = {
	items: number
	lots: number
	minQuantity: boolean
	expiry: (n: number) => string | null
	archived?: number
}

const near = (n: number) => `2026-12-0${3 + (n % NEAR_WINDOW_DAYS)}`
const farOr = (nearEvery: number) => (n: number) => (n % nearEvery === 0 ? near(n) : `2027-0${1 + (n % 6)}-15`)
const far = () => '2027-06-01'

async function measure(label: string, shape: Shape) {
	const h = harness({ now: () => NOW, env: { EXPOSE_D1_ROWS: '1' } })
	const alice = await member(h, 'alice')
	const first = await alice.item({ name: 'x0', minQuantity: shape.minQuantity ? 5 : null })
	const db = testEnv().DB
	const householdId = (await db.prepare('SELECT household_id AS id FROM item WHERE id = ?').bind(first.id).first<{ id: string }>())!.id
	const categoryId = (await alice.category(0)).id
	const itemIds: string[] = [first.id]
	const itemInserts = []
	for (let i = 1; i < shape.items; i++) {
		const id = crypto.randomUUID()
		itemIds.push(id)
		itemInserts.push(
			db
				.prepare(
					"INSERT INTO item (id, household_id, name, unit, category_id, min_quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
				)
				.bind(id, householdId, `x${i}`, '個', categoryId, shape.minQuantity ? 5 : null),
		)
	}
	for (let i = 0; i < itemInserts.length; i += 50) await db.batch(itemInserts.slice(i, i + 50))
	const lotInserts = Array.from({ length: shape.lots }, (_, n) =>
		db
			.prepare(
				"INSERT INTO lot (id, household_id, item_id, initial_quantity, remaining, expires_on, purchased_on, created_at) VALUES (?, ?, ?, 1, 1, ?, '2026-12-01', '2026-12-01T00:00:00.000Z')",
			)
			.bind(crypto.randomUUID(), householdId, itemIds[n % itemIds.length], shape.expiry(n)),
	)
	for (let i = 0; i < lotInserts.length; i += 50) await db.batch(lotInserts.slice(i, i + 50))
	if (shape.archived) {
		await db
			.prepare(
				"UPDATE item SET archived_at = '2026-12-02T00:00:00.000Z' WHERE household_id = ? AND rowid IN (SELECT rowid FROM item WHERE household_id = ? LIMIT ?)",
			)
			.bind(householdId, householdId, shape.archived)
			.run()
	}
	const res = await alice.send('GET', '/api/home')
	expect(res.status).toBe(200)
	const body = (await res.json()) as { expiring: unknown[]; low: unknown[] }
	const rowsRead = Number(res.headers.get('x-d1-rows-read'))
	console.log(`${label}: rows-read=${rowsRead} expiring=${body.expiring.length} low=${body.low.length}`)
	return rowsRead
}

const withinBudget: [string, Shape][] = [
	['D2 item1 lots500 all-near nomin', { items: 1, lots: 500, minQuantity: false, expiry: near }],
	['L items20 lots500 10pct-near nomin', { items: 20, lots: 500, minQuantity: false, expiry: farOr(10) }],
	['E items50 lots500 all-near nomin', { items: 50, lots: 500, minQuantity: false, expiry: near }],
	['I items200 lots500 all-near nomin', { items: 200, lots: 500, minQuantity: false, expiry: near }],
	['J items200 lots500 10pct-near nomin', { items: 200, lots: 500, minQuantity: false, expiry: farOr(10) }],
	['K items200 lots500 10pct-near min', { items: 200, lots: 500, minQuantity: true, expiry: farOr(10) }],
	['H items100 lots500 far nomin', { items: 100, lots: 500, minQuantity: false, expiry: far }],
]

const aboveBudget: [string, Shape][] = [
	['D item1 lots500 all-near min', { items: 1, lots: 500, minQuantity: true, expiry: near }],
	['A items200 lots500 all-near min', { items: 200, lots: 500, minQuantity: true, expiry: near }],
	['B items500 lots500 all-near min', { items: 500, lots: 500, minQuantity: true, expiry: near }],
	['C items500 lots500 far min', { items: 500, lots: 500, minQuantity: true, expiry: far }],
	['F items500 lots500 null-expiry min', { items: 500, lots: 500, minQuantity: true, expiry: () => null }],
	['G items500 lots500 all-near archived250 min', { items: 500, lots: 500, minQuantity: true, expiry: near, archived: 250 }],
]

describe('GET /api/home with 500 lots', () => {
	it.each(withinBudget)('reads at most 1,500 D1 rows: %s', async (label, shape) => {
		expect(await measure(label, shape)).toBeLessThanOrEqual(MAX_ROWS_READ)
	})

	it.each(aboveBudget)('stays under the pre-fix reads, logged only: %s', async (label, shape) => {
		expect(await measure(label, shape)).toBeLessThanOrEqual(PRE_FIX_ROWS_READ[label.split(' ')[0] as string] as number)
	})
})
