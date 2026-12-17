import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { StockedItemDto } from '../../shared/api'
import {
	type CategoryId,
	type ItemId,
	type LocalDate,
	type LotId,
	newItemId,
	newLotId,
	newShoppingListEntryId,
	newStockEventId,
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
	restocks: { itemId: ItemId; lotId: LotId; quantity: number; expiresOn: LocalDate | null; purchasedOn: LocalDate }[]
	takes: { itemId: ItemId; lotId: LotId; take: number }[]
	listAdds: { itemId: ItemId; quantity: number }[]
	itemIds: ItemId[]
}

export type PlanFailure =
	| { kind: 'itemNotFound' }
	| { kind: 'insufficient_stock'; itemId: ItemId; available: number }

const clampQuantity = (quantity: number) => Math.min(quantity, MAX_STOCK_QUANTITY)

export function planApply(
	input: ApplyInput,
	snapshot: Snapshot,
	today: LocalDate,
	makeId: { item: () => ItemId; lot: () => LotId } = { item: newItemId, lot: newLotId },
): Plan | PlanFailure {
	const state = new Map(snapshot.items)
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

	const itemIds = new Set<ItemId>()
	const restocks: Plan['restocks'] = []
	const consumes = new Map<ItemId, { all: boolean; quantity: number }>()
	const listWanted = new Map<ItemId, number | null>()

	for (const op of input.operations) {
		const itemId = resolve(op.kind === 'consume' ? { kind: 'existing', itemId: op.itemId } : op.item)
		if (!itemId) return { kind: 'itemNotFound' }
		itemIds.add(itemId)
		if (op.kind === 'restock') {
			restocks.push({ itemId, lotId: makeId.lot(), quantity: op.quantity, expiresOn: op.expiresOn, purchasedOn: today })
		} else if (op.kind === 'consume') {
			const sum = consumes.get(itemId) ?? { all: false, quantity: 0 }
			if ('all' in op.amount) sum.all = true
			else sum.quantity += op.amount.quantity
			consumes.set(itemId, sum)
		} else if (!listWanted.has(itemId)) {
			listWanted.set(itemId, op.quantity)
		}
	}

	const takes: Plan['takes'] = []
	const taken = new Map<ItemId, number>()
	for (const [itemId, want] of consumes) {
		const lots = state.get(itemId)?.lots ?? []
		const allocation = want.all
			? { kind: 'ok' as const, takes: allocateAll(lots) }
			: allocateConsumption(lots, want.quantity)
		if (allocation.kind === 'insufficient_stock') {
			return { kind: 'insufficient_stock', itemId, available: allocation.available }
		}
		for (const { lotId, take } of allocation.takes) takes.push({ itemId, lotId, take })
		taken.set(itemId, allocation.takes.reduce((sum, t) => sum + t.take, 0))
	}

	const restocked = (itemId: ItemId) =>
		restocks.filter((r) => r.itemId === itemId).reduce((sum, r) => sum + r.quantity, 0)
	const listAdds: Plan['listAdds'] = [...listWanted].map(([itemId, quantity]) => {
		const current = state.get(itemId)
		const after = availableQuantity(current?.lots ?? []) - (taken.get(itemId) ?? 0) + restocked(itemId)
		return { itemId, quantity: clampQuantity(quantity ?? listQuantity(after, current?.minQuantity ?? null)) }
	})

	return { createItems, restocks, takes, listAdds, itemIds: [...itemIds] }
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
): Promise<ApplyResult> {
	const at = toInstant(now)
	const today = todayInTokyo(now)
	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		const { snapshot, applied } = await readSnapshot(db, scope, input)
		if (applied) return replay(db, scope, input)
		const plan = planApply(input, snapshot, today)
		if ('kind' in plan) return plan

		const eventId = newStockEventId()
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
					remaining: r.quantity,
					expiresOn: r.expiresOn,
					purchasedOn: r.purchasedOn,
					createdAt: at,
				}),
			),
			...plan.restocks.map((r) =>
				db.insert(stockEventLine).values({
					eventId,
					householdId: scope.householdId,
					itemId: r.itemId,
					lotId: r.lotId,
					delta: r.quantity,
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
						id: newShoppingListEntryId(),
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
