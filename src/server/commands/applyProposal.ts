import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { StockedItemDto } from '../../shared/api'
import {
	type CategoryId,
	type Instant,
	type ItemId,
	type LocalDate,
	type LotId,
	type IdFactory,
	realIds,
	toInstant,
} from '../../shared/ids'
import type { applyProposalRequestSchema } from '../../shared/proposalApi'
import {
	type LotState,
	allocateAll,
	allocateConsumption,
	availableQuantity,
	listQuantity,
	todayInTokyo,
} from '../../shared/stock'
import { MAX_STOCK_QUANTITY } from '../../shared/api'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { learnShelfLife, shelfLifeBetween } from '../db/repo/shelfLife'
import { category, item, lot, shoppingListEntry, stockEvent, stockEventLine } from '../db/schema'
import {
	MAX_RETRIES,
	type Statements,
	eventExists,
	inIds,
	isCheckViolation,
	openLot,
	quantitiesQuery,
	withZeros,
} from './stockSupport'

export type ApplyInput = z.output<typeof applyProposalRequestSchema>
type ApplyOperation = ApplyInput['operations'][number]
type ApplyItemRef = Extract<ApplyOperation, { item: unknown }>['item']

export const NEW_ITEM_UNIT = '個'

export type Snapshot = {
	items: ReadonlyMap<ItemId, { minQuantity: number | null; lots: readonly LotState[] }>
	nameToItemId: ReadonlyMap<string, ItemId>
	categoryIds: ReadonlySet<CategoryId>
}

export type Plan = {
	createItems: { id: ItemId; name: string; categoryId: CategoryId }[]
	// consumed は、同じ反映の後ろの消費が、この補充のロットから使う個数。ロットは残り quantity - consumed で入れる。
	restocks: {
		itemId: ItemId
		lotId: LotId
		quantity: number
		consumed: number
		expiresOn: LocalDate | null
		purchasedOn: LocalDate
	}[]
	// 反映前からあるロットから使う個数。1ロット1件。
	takes: { itemId: ItemId; lotId: LotId; take: number }[]
	// 期限つきの補充を覚えさせる。品目ごとに、書かれた順で最後の期限つきの補充の日数。
	shelfLives: { itemId: ItemId; days: number }[]
	listAdds: { itemId: ItemId; quantity: number }[]
	itemIds: ItemId[]
}

export type PlanFailure =
	| { kind: 'itemNotFound' }
	| { kind: 'insufficient_stock'; itemId: ItemId; available: number }

const clampQuantity = (quantity: number) => Math.min(quantity, MAX_STOCK_QUANTITY)

// 操作を書かれた順に、品目ごとのロットの一覧（反映前のロットと、先の補充が作るロット）の上で進める。
export function planApply(
	input: ApplyInput,
	snapshot: Snapshot,
	today: LocalDate,
	at: Instant,
	makeId: Pick<IdFactory, 'item' | 'lot'> = realIds,
): Plan | PlanFailure {
	const state = new Map<ItemId, { minQuantity: number | null; lots: LotState[] }>(
		[...snapshot.items].map(([id, { minQuantity, lots }]) => [id, { minQuantity, lots: [...lots] }]),
	)
	const names = new Map(snapshot.nameToItemId)
	const keyToId = new Map<string, ItemId>()
	const newByKey = new Map(input.newItems.map((spec) => [spec.key, spec]))
	const createItems: Plan['createItems'] = []

	const resolve = (ref: ApplyItemRef): ItemId | null => {
		if (ref.kind === 'existing') return state.has(ref.itemId) ? ref.itemId : null
		const known = keyToId.get(ref.key)
		if (known) return known
		const spec = newByKey.get(ref.key)
		if (!spec) return null
		let id = names.get(spec.name)
		if (!id) {
			if (!snapshot.categoryIds.has(spec.categoryId)) return null
			id = makeId.item()
			createItems.push({ id, name: spec.name, categoryId: spec.categoryId })
			names.set(spec.name, id)
			state.set(id, { minQuantity: null, lots: [] })
		}
		keyToId.set(ref.key, id)
		return id
	}

	// 補充のロットの購入日。レシートは印字の日付（なければ今日）、文章は今日。
	const purchasedOn = input.source === 'receipt' ? (input.purchasedOn ?? today) : today
	const itemIds = new Set<ItemId>()
	const restocks: Plan['restocks'] = []
	const planned = new Map<LotId, Plan['restocks'][number]>()
	const takeByLot = new Map<LotId, Plan['takes'][number]>()
	const listWanted = new Map<ItemId, number | null>()
	const shelfLives = new Map<ItemId, number>()

	for (const op of input.operations) {
		const itemId = resolve(op.kind === 'consume' ? { kind: 'existing', itemId: op.itemId } : op.item)
		const current = itemId ? state.get(itemId) : undefined
		if (!itemId || !current) return { kind: 'itemNotFound' }
		itemIds.add(itemId)
		if (op.kind === 'restock') {
			const lotId = makeId.lot()
			const restocked = { itemId, lotId, quantity: op.quantity, consumed: 0, expiresOn: op.expiresOn, purchasedOn }
			restocks.push(restocked)
			if (op.expiresOn) shelfLives.set(itemId, shelfLifeBetween(purchasedOn, op.expiresOn))
			planned.set(lotId, restocked)
			current.lots.push({ id: lotId, remaining: op.quantity, expiresOn: op.expiresOn, purchasedOn, createdAt: at })
		} else if (op.kind === 'consume') {
			const allocation =
				'all' in op.amount
					? { kind: 'ok' as const, takes: allocateAll(current.lots) }
					: allocateConsumption(current.lots, op.amount.quantity)
			if (allocation.kind === 'insufficient_stock') {
				return { kind: 'insufficient_stock', itemId, available: allocation.available }
			}
			for (const { lotId, take } of allocation.takes) {
				const fresh = planned.get(lotId)
				if (fresh) fresh.consumed += take
				else {
					const sum = takeByLot.get(lotId) ?? { itemId, lotId, take: 0 }
					sum.take += take
					takeByLot.set(lotId, sum)
				}
				current.lots = current.lots.map((lot) => (lot.id === lotId ? { ...lot, remaining: lot.remaining - take } : lot))
			}
		} else if (!listWanted.has(itemId)) {
			listWanted.set(itemId, op.quantity)
		}
	}

	const listAdds: Plan['listAdds'] = [...listWanted].map(([itemId, quantity]) => {
		const current = state.get(itemId)
		const after = availableQuantity(current?.lots ?? [])
		return { itemId, quantity: clampQuantity(quantity ?? listQuantity(after, current?.minQuantity ?? null)) }
	})

	return {
		createItems,
		restocks,
		takes: [...takeByLot.values()],
		shelfLives: [...shelfLives].map(([itemId, days]) => ({ itemId, days })),
		listAdds,
		itemIds: [...itemIds],
	}
}

export type ApplyResult =
	| { kind: 'ok'; items: StockedItemDto[] }
	| { kind: 'duplicate'; items: StockedItemDto[] }
	| { kind: 'itemNotFound' }
	| { kind: 'insufficient_stock'; itemId: ItemId; available: number }
	| { kind: 'conflict' }

async function readSnapshot(db: Db, scope: HouseholdScope, input: ApplyInput) {
	const existingIds = input.operations.flatMap((op) =>
		op.kind === 'consume' ? [op.itemId] : op.item.kind === 'existing' ? [op.item.itemId] : [],
	)
	const wanted = and(
		eq(item.householdId, scope.householdId),
		isNull(item.archivedAt),
		or(sql`${item.id} IN ${inIds(existingIds)}`, sql`${item.name} IN ${inIds(input.newItems.map((n) => n.name))}`),
	)
	const [items, lots, categories, events] = await db.batch([
		db
			.select({ id: item.id, name: item.name, minQuantity: item.minQuantity })
			.from(item)
			.where(wanted)
			.orderBy(asc(item.createdAt), asc(item.id)),
		db
			.select({
				id: lot.id,
				itemId: lot.itemId,
				remaining: lot.remaining,
				expiresOn: lot.expiresOn,
				purchasedOn: lot.purchasedOn,
				createdAt: lot.createdAt,
			})
			.from(lot)
			.where(
				and(
					eq(lot.householdId, scope.householdId),
					openLot,
					sql`${lot.itemId} IN ${db.select({ id: item.id }).from(item).where(wanted)}`,
				),
			),
		db
			.select({ id: category.id })
			.from(category)
			.where(
				and(
					eq(category.householdId, scope.householdId),
					sql`${category.id} IN ${inIds(input.newItems.map((n) => n.categoryId))}`,
				),
			),
		db
			.select({ id: stockEvent.id })
			.from(stockEvent)
			.where(and(eq(stockEvent.householdId, scope.householdId), eq(stockEvent.requestId, input.requestId))),
	])
	const wantedNames = new Set(input.newItems.map((n) => n.name))
	const nameToItemId = new Map<string, ItemId>()
	const byItem = new Map<ItemId, { minQuantity: number | null; lots: LotState[] }>()
	for (const row of items) {
		byItem.set(row.id, { minQuantity: row.minQuantity, lots: [] })
		if (wantedNames.has(row.name) && !nameToItemId.has(row.name)) nameToItemId.set(row.name, row.id)
	}
	for (const { itemId, ...state } of lots) byItem.get(itemId)?.lots.push(state)
	const snapshot: Snapshot = {
		items: byItem,
		nameToItemId,
		categoryIds: new Set(categories.map((row) => row.id)),
	}
	return { snapshot, applied: events.length > 0, existingIds }
}

// すでに反映した同じ requestId の再送。今の個数を返す。
async function replay(db: Db, scope: HouseholdScope, input: ApplyInput): Promise<ApplyResult> {
	const { snapshot, existingIds } = await readSnapshot(db, scope, input)
	const ids = new Set<ItemId>(existingIds.filter((id) => snapshot.items.has(id)))
	for (const spec of input.newItems) {
		const id = snapshot.nameToItemId.get(spec.name)
		if (id) ids.add(id)
	}
	const itemIds = [...ids]
	const rows = await quantitiesQuery(db, scope, itemIds)
	return { kind: 'duplicate', items: withZeros(itemIds, rows) }
}

export async function applyProposal(
	db: Db,
	scope: HouseholdScope,
	input: ApplyInput,
	now: Date,
	ids: IdFactory = realIds,
): Promise<ApplyResult> {
	const at = toInstant(now)
	const today = todayInTokyo(now)
	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		const { snapshot, applied } = await readSnapshot(db, scope, input)
		if (applied) return replay(db, scope, input)
		const plan = planApply(input, snapshot, today, at, ids)
		if ('kind' in plan) return plan

		const eventId = ids.stockEvent()
		const restockedItemIds = [...new Set(plan.restocks.map((r) => r.itemId))]
		const statements: Statements = [
			db.insert(stockEvent).values({
				id: eventId,
				householdId: scope.householdId,
				actorUserId: scope.userId,
				requestId: input.requestId,
				source: input.source,
				createdAt: at,
			}),
			...plan.createItems.map((created) =>
				db.insert(item).values({
					id: created.id,
					householdId: scope.householdId,
					name: created.name,
					unit: NEW_ITEM_UNIT,
					categoryId: created.categoryId,
					usualStoreId: null,
					minQuantity: null,
					createdAt: at,
					updatedAt: at,
				}),
			),
			...plan.restocks.map((r) =>
				db.insert(lot).values({
					id: r.lotId,
					householdId: scope.householdId,
					itemId: r.itemId,
					initialQuantity: r.quantity,
					remaining: r.quantity - r.consumed,
					expiresOn: r.expiresOn,
					purchasedOn: r.purchasedOn,
					createdAt: at,
				}),
			),
			// 1イベントに同じロットの行は1つ（主キーが (event_id, lot_id)）。補充してすぐ使った分は差し引いた1行にし、全部使ったロットは行を書かない。
			...plan.restocks
				.filter((r) => r.quantity > r.consumed)
				.map((r) =>
					db.insert(stockEventLine).values({
						eventId,
						householdId: scope.householdId,
						itemId: r.itemId,
						lotId: r.lotId,
						delta: r.quantity - r.consumed,
						reason: 'restock',
					}),
				),
			...plan.takes.map(({ lotId, take }) =>
				db
					.update(lot)
					.set({ remaining: sql`${lot.remaining} - ${take}` })
					.where(and(eq(lot.id, lotId), eq(lot.householdId, scope.householdId))),
			),
			...plan.takes.map(({ itemId, lotId, take }) =>
				db.insert(stockEventLine).values({
					eventId,
					householdId: scope.householdId,
					itemId,
					lotId,
					delta: -take,
					reason: 'consume',
				}),
			),
			...plan.shelfLives.map(({ itemId, days }) => learnShelfLife(db, scope, itemId, days)),
			...(restockedItemIds.length === 0
				? []
				: [
						db
							.update(shoppingListEntry)
							.set({ state: 'bought', boughtAt: at, eventId })
							.where(
								and(
									eq(shoppingListEntry.householdId, scope.householdId),
									eq(shoppingListEntry.state, 'open'),
									sql`${shoppingListEntry.itemId} IN ${inIds(restockedItemIds)}`,
								),
							),
					]),
			...plan.listAdds.map((add) =>
				db
					.insert(shoppingListEntry)
					.values({
						id: ids.shoppingEntry(),
						householdId: scope.householdId,
						itemId: add.itemId,
						quantity: add.quantity,
						addedBy: scope.userId,
						addedAt: at,
						state: 'open',
					})
					.onConflictDoNothing(),
			),
			quantitiesQuery(db, scope, plan.itemIds),
		] as unknown as Statements
		try {
			const results = await db.batch(statements)
			return { kind: 'ok', items: withZeros(plan.itemIds, results[results.length - 1] as StockedItemDto[]) }
		} catch (error) {
			if (await eventExists(db, scope, input.requestId)) return replay(db, scope, input)
			if (!isCheckViolation(error)) throw error
		}
	}
	return { kind: 'conflict' }
}
