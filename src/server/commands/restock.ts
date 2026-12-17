import { and, eq, isNull, sql } from 'drizzle-orm'
import type { StockedItemDto } from '../../shared/api'
import { type ItemId, type LocalDate, type ShoppingListEntryId, newLotId, newStockEventId, toInstant } from '../../shared/ids'
import { type StockSource, todayInTokyo } from '../../shared/stock'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { item, lot, shoppingListEntry, stockEvent, stockEventLine } from '../db/schema'
import { learnShelfLife, shelfLifeBetween } from '../db/repo/shelfLife'
import { type Statements, findDuplicate, quantitiesQuery, withZeros } from './stockSupport'

export type RestockInput = {
	requestId: string
	source: StockSource
	itemId: ItemId
	quantity: number
	expiresOn: LocalDate | null
	purchasedOn?: LocalDate | undefined
	entryId?: ShoppingListEntryId | undefined
}

export type RestockResult =
	| { kind: 'ok'; items: StockedItemDto[] }
	| { kind: 'duplicate'; items: StockedItemDto[] }
	| { kind: 'itemNotFound' }
	| { kind: 'entryNotOpen' }

export async function restock(
	db: Db,
	scope: HouseholdScope,
	input: RestockInput,
	now: Date,
): Promise<RestockResult> {
	const at = toInstant(now)
	const eventId = newStockEventId()
	const lotId = newLotId()
	const openEntry = (entryId: ShoppingListEntryId) =>
		sql`EXISTS (SELECT 1 FROM shopping_list_entry AS guard WHERE guard.household_id = item.household_id AND guard.item_id = item.id AND guard.id = ${entryId} AND guard.state = 'open')`
	const purchasedOn = input.purchasedOn ?? todayInTokyo(now)
	try {
		const results = await db.batch([
			db.insert(stockEvent).values({
				id: eventId,
				householdId: scope.householdId,
				actorUserId: scope.userId,
				requestId: input.requestId,
				source: input.source,
				createdAt: at,
			}),
			db.insert(lot).select(
				db
					.select({
						id: sql<string>`${lotId}`.as('id'),
						householdId: item.householdId,
						itemId: item.id,
						initialQuantity: sql<number>`${input.quantity}`.as('initial_quantity'),
						remaining: sql<number>`${input.quantity}`.as('remaining'),
						expiresOn: sql<string | null>`${input.expiresOn}`.as('expires_on'),
						purchasedOn: sql<string>`${purchasedOn}`.as('purchased_on'),
						createdAt: sql<string>`${at}`.as('created_at'),
					})
					.from(item)
					.where(
						and(
							eq(item.id, input.itemId),
							eq(item.householdId, scope.householdId),
							isNull(item.archivedAt),
							input.entryId ? openEntry(input.entryId) : undefined,
						),
					),
			),
			db.insert(stockEventLine).values({
				eventId,
				householdId: scope.householdId,
				itemId: input.itemId,
				lotId,
				delta: input.quantity,
				reason: 'restock',
			}),
			db
				.update(shoppingListEntry)
				.set({ state: 'bought', boughtAt: at, eventId })
				.where(
					and(
						eq(shoppingListEntry.householdId, scope.householdId),
						eq(shoppingListEntry.itemId, input.itemId),
						eq(shoppingListEntry.state, 'open'),
					),
				),
			...(input.expiresOn ? [learnShelfLife(db, scope, input.itemId, shelfLifeBetween(purchasedOn, input.expiresOn))] : []),
			quantitiesQuery(db, scope, [input.itemId]),
		] as unknown as Statements)
		return { kind: 'ok', items: withZeros([input.itemId], results[results.length - 1] as StockedItemDto[]) }
	} catch (error) {
		const duplicate = await findDuplicate(db, scope, input.requestId)
		if (duplicate) return { kind: 'duplicate', items: duplicate }
		const found = await db
			.select({ id: item.id })
			.from(item)
			.where(and(eq(item.id, input.itemId), eq(item.householdId, scope.householdId), isNull(item.archivedAt)))
			.get()
		if (!found) return { kind: 'itemNotFound' }
		if (input.entryId && !(await isOpenEntry(db, scope, input.entryId))) return { kind: 'entryNotOpen' }
		throw error
	}
}

async function isOpenEntry(db: Db, scope: HouseholdScope, entryId: ShoppingListEntryId): Promise<boolean> {
	const found = await db
		.select({ id: shoppingListEntry.id })
		.from(shoppingListEntry)
		.where(
			and(
				eq(shoppingListEntry.id, entryId),
				eq(shoppingListEntry.householdId, scope.householdId),
				eq(shoppingListEntry.state, 'open'),
			),
		)
		.get()
	return found !== undefined
}
