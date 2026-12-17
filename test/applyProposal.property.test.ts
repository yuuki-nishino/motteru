import fc from 'fast-check'
import { beforeAll, describe, expect, it } from 'vitest'
import type { HouseholdScope } from '../src/server/auth/scope'
import { type ApplyInput, applyProposal } from '../src/server/commands/applyProposal'
import { createDb } from '../src/server/db/client'
import type { CategoryId, ItemId, LocalDate } from '../src/shared/ids'
import { harness, resetDb, testEnv } from './helpers'
import { member } from './member'

const NOW = new Date('2026-12-17T03:00:00Z')
const BASE_NAMES = ['牛乳', '卵', 'ヨーグルト', '醤油']
const NEW_NAMES = ['卵', '牛乳', 'にんじん', 'ねぎ', 'ねぎ']

const DB = () => testEnv().DB
const rows = async <T>(sql: string, ...binds: unknown[]) => (await DB().prepare(sql).bind(...binds).all<T>()).results

type Seed = { remaining: number; expiresOn: string | null }[][]
type Ctx = { scope: HouseholdScope; baseIds: ItemId[]; categoryId: CategoryId }
let ctx: Ctx

beforeAll(async () => {
	await resetDb()
	const m = await member(harness(), 'prop')
	const baseIds: ItemId[] = []
	for (const name of BASE_NAMES) baseIds.push((await m.item({ name, minQuantity: name === '卵' ? 3 : null })).id as ItemId)
	const owner = await DB().prepare('SELECT household_id AS householdId, user_id AS userId FROM membership').first<{ householdId: string; userId: string }>()
	const category = await DB().prepare('SELECT id FROM category LIMIT 1').first<{ id: string }>()
	ctx = {
		scope: owner as unknown as HouseholdScope,
		baseIds,
		categoryId: category?.id as CategoryId,
	}
})

async function reset(seed: Seed) {
	const db = DB()
	for (const table of ['shopping_list_entry', 'stock_event_line', 'stock_event', 'lot']) await db.prepare(`DELETE FROM ${table}`).run()
	await db.prepare('DELETE FROM item WHERE id NOT IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ctx.baseIds)).run()
	const seedEvent = crypto.randomUUID()
	const statements = [
		db
			.prepare("INSERT INTO stock_event (id, household_id, actor_user_id, request_id, source, created_at) VALUES (?, ?, ?, ?, 'manual', '2026-12-01T00:00:00.000Z')")
			.bind(seedEvent, ctx.scope.householdId, ctx.scope.userId, `seed-${seedEvent}`),
	]
	seed.forEach((lots, index) => {
		for (const { remaining, expiresOn } of lots) {
			const lotId = crypto.randomUUID()
			statements.push(
				db
					.prepare("INSERT INTO lot (id, household_id, item_id, initial_quantity, remaining, expires_on, purchased_on, created_at) VALUES (?, ?, ?, ?, ?, ?, '2026-12-01', '2026-12-01T00:00:00.000Z')")
					.bind(lotId, ctx.scope.householdId, ctx.baseIds[index], remaining + 1, remaining, expiresOn),
			)
			if (remaining > 0) {
				statements.push(
					db
						.prepare("INSERT INTO stock_event_line (event_id, household_id, item_id, lot_id, delta, reason) VALUES (?, ?, ?, ?, ?, 'restock')")
						.bind(seedEvent, ctx.scope.householdId, ctx.baseIds[index], lotId, remaining),
				)
			}
		}
	})
	await db.batch(statements)
}

const state = async () => ({
	items: await rows('SELECT id, name FROM item ORDER BY id'),
	lots: await rows('SELECT id, item_id, remaining FROM lot ORDER BY id'),
	events: await rows('SELECT id FROM stock_event ORDER BY id'),
	lines: await rows('SELECT event_id, lot_id, delta FROM stock_event_line ORDER BY lot_id, event_id'),
	list: await rows('SELECT id, item_id, state, quantity FROM shopping_list_entry ORDER BY id'),
})

const seedArb: fc.Arbitrary<Seed> = fc.array(
	fc.array(
		fc.record({
			remaining: fc.integer({ min: 0, max: 6 }),
			expiresOn: fc.option(fc.integer({ min: 1, max: 28 }).map((d) => `2026-12-${String(d).padStart(2, '0')}`), { nil: null }),
		}),
		{ maxLength: 3 },
	),
	{ minLength: BASE_NAMES.length, maxLength: BASE_NAMES.length },
)

const KEYS = ['k0', 'k1', 'k2'] as const

// 案は、既存の品目4つと新しい品目3つ（名前は既存と重なることも、互いに重なることもある）を指す。
const operationArb = (baseIds: readonly ItemId[]): fc.Arbitrary<ApplyInput['operations'][number]> => {
	const existing = fc.constantFrom(...baseIds).map((itemId) => ({ kind: 'existing' as const, itemId }))
	const fresh = fc.constantFrom(...KEYS).map((key) => ({ kind: 'new' as const, key }))
	const ref = fc.oneof(existing, fresh)
	const quantity = fc.integer({ min: 1, max: 5 })
	return fc.oneof(
		fc.record({ kind: fc.constant('restock' as const), item: ref, quantity, expiresOn: fc.option(fc.constant('2026-12-30' as LocalDate), { nil: null }) }),
		fc.record({
			kind: fc.constant('consume' as const),
			itemId: fc.constantFrom(...baseIds),
			amount: fc.oneof(quantity.map((q) => ({ quantity: q })), fc.constant({ all: true as const })),
		}),
		fc.record({ kind: fc.constant('addToList' as const), item: ref, quantity: fc.option(quantity, { nil: null }) }),
	)
}

const inputArb = (): fc.Arbitrary<ApplyInput> =>
	fc.record({
		requestId: fc.uuid(),
		source: fc.constant('text' as const),
		newItems: fc
			.tuple(...KEYS.map(() => fc.constantFrom(...NEW_NAMES)))
			.map((names) => KEYS.map((key, i) => ({ key, name: names[i] as string, categoryId: ctx.categoryId }))),
		operations: fc.array(operationArb(ctx.baseIds), { minLength: 1, maxLength: 8 }),
	})

type Oracle = { ok: true; quantity: Map<string, number> } | { ok: false }

// 補充は反映前の在庫には足さないので、消費は反映前の個数だけを見る。
function oracle(input: ApplyInput, initial: Map<string, number>): Oracle {
	const nameOfKey = new Map(input.newItems.map((n) => [n.key, n.name]))
	const idOf = (ref: { kind: 'existing'; itemId: string } | { kind: 'new'; key: string }) => {
		if (ref.kind === 'existing') return ref.itemId
		const name = nameOfKey.get(ref.key) as string
		const base = BASE_NAMES.indexOf(name)
		return base === -1 ? `new:${name}` : (ctx.baseIds[base] as string)
	}
	const consumed = new Map<string, { all: boolean; sum: number }>()
	const restocked = new Map<string, number>()
	const touched = new Set<string>()
	for (const op of input.operations) {
		if (op.kind === 'consume') {
			touched.add(op.itemId)
			const c = consumed.get(op.itemId) ?? { all: false, sum: 0 }
			if ('all' in op.amount) c.all = true
			else c.sum += op.amount.quantity
			consumed.set(op.itemId, c)
		} else {
			const id = idOf(op.item)
			touched.add(id)
			if (op.kind === 'restock') restocked.set(id, (restocked.get(id) ?? 0) + op.quantity)
		}
	}
	const quantity = new Map<string, number>()
	for (const id of touched) {
		const start = initial.get(id) ?? 0
		const c = consumed.get(id)
		if (c && !c.all && c.sum > start) return { ok: false }
		quantity.set(id, start - (c ? (c.all ? start : c.sum) : 0) + (restocked.get(id) ?? 0))
	}
	return { ok: true, quantity }
}

async function checkInvariants() {
	const negative = await rows('SELECT id FROM lot WHERE remaining < 0')
	expect(negative).toEqual([])
	const unbalanced = await rows(
		`SELECT lot.item_id AS itemId, SUM(lot.remaining) AS leftover,
			(SELECT COALESCE(SUM(delta), 0) FROM stock_event_line WHERE stock_event_line.item_id = lot.item_id) AS ledger
		FROM lot GROUP BY lot.item_id HAVING leftover <> ledger`,
	)
	expect(unbalanced).toEqual([])
}

describe('applyProposal (property-based, against D1)', () => {
	it('either applies everything as modelled or changes nothing, and keeps I1 and I3', async () => {
		await fc.assert(
			fc
				.asyncProperty(seedArb, inputArb(), async (seed, input) => {
					await reset(seed)
					const initial = new Map(ctx.baseIds.map((id, i) => [id as string, (seed[i] ?? []).reduce((sum, lot) => sum + lot.remaining, 0)]))
					await checkInvariants()
					const before = await state()
					const expected = oracle(input, initial)

					const result = await applyProposal(createDb(DB()), ctx.scope, input, NOW)

					await checkInvariants()
					if (!expected.ok) {
						expect(result.kind).toBe('insufficient_stock')
						expect(await state()).toEqual(before)
						return
					}
					expect(result.kind).toBe('ok')
					if (result.kind !== 'ok') return
					const itemsNow = await rows<{ id: string; name: string }>('SELECT id, name FROM item')
					const quantityNow = new Map(
						(await rows<{ itemId: string; n: number }>('SELECT item_id AS itemId, SUM(remaining) AS n FROM lot GROUP BY item_id')).map((r) => [r.itemId, r.n]),
					)
					for (const [id, want] of expected.quantity) {
						const actualId = id.startsWith('new:') ? itemsNow.find((i) => `new:${i.name}` === id)?.id : id
						expect(actualId, `item for ${id}`).toBeDefined()
						expect(quantityNow.get(actualId as string) ?? 0, `quantity of ${id}`).toBe(want)
						expect(result.items.find((i) => i.itemId === actualId)?.quantity, `response for ${id}`).toBe(want)
					}
					const freshNames = new Set([...expected.quantity.keys()].filter((id) => id.startsWith('new:')))
					expect(itemsNow).toHaveLength(BASE_NAMES.length + freshNames.size)
					expect((await state()).events).toHaveLength(before.events.length + 1)

					const after = await state()
					const again = await applyProposal(createDb(DB()), ctx.scope, input, NOW)
					expect(again.kind).toBe('duplicate')
					expect(await state()).toEqual(after)
				}),
			{ numRuns: 60 },
		)
	}, 120_000)
})
