import { and, eq, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { StockedItemDto } from '../../shared/api'
import type { ItemId } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { lot, stockEvent, stockEventLine } from '../db/schema'

export const MAX_RETRIES = 12

export type Statements = [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]

export const inIds = (ids: readonly string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`

export const openLot = sql`${lot.remaining} > 0`

export function isCheckViolation(error: unknown): boolean {
	for (let cause = error; cause instanceof Error; cause = cause.cause) {
		if (cause.message.includes('CHECK constraint failed')) return true
	}
	return false
}

export const quantitiesQuery = (db: Db, scope: HouseholdScope, itemIds: readonly ItemId[]) =>
	db
		.select({ itemId: lot.itemId, quantity: sql<number>`SUM(${lot.remaining})`.mapWith(Number) })
		.from(lot)
		.where(and(eq(lot.householdId, scope.householdId), sql`${lot.itemId} IN ${inIds(itemIds)}`, openLot))
		.groupBy(lot.itemId)

export function withZeros(itemIds: readonly ItemId[], rows: readonly StockedItemDto[]): StockedItemDto[] {
	const found = new Map(rows.map((row) => [row.itemId, row.quantity]))
	return itemIds.map((itemId) => ({ itemId, quantity: found.get(itemId) ?? 0 }))
}

export async function findDuplicate(
	db: Db,
	scope: HouseholdScope,
	requestId: string,
): Promise<StockedItemDto[] | null> {
	const eventItems = db
		.selectDistinct({ itemId: stockEventLine.itemId })
		.from(stockEventLine)
		.innerJoin(
			stockEvent,
			and(eq(stockEvent.householdId, stockEventLine.householdId), eq(stockEvent.id, stockEventLine.eventId)),
		)
		.where(and(eq(stockEvent.householdId, scope.householdId), eq(stockEvent.requestId, requestId)))
	const [items, quantities] = await db.batch([
		eventItems,
		db
			.select({ itemId: lot.itemId, quantity: sql<number>`SUM(${lot.remaining})`.mapWith(Number) })
			.from(lot)
			.where(and(eq(lot.householdId, scope.householdId), sql`${lot.itemId} IN ${eventItems}`, openLot))
			.groupBy(lot.itemId),
	])
	if (items.length === 0) return null
	return withZeros(
		items.map((row) => row.itemId),
		quantities,
	)
}

export async function eventExists(db: Db, scope: HouseholdScope, requestId: string): Promise<boolean> {
	const [found] = await db
		.select({ id: stockEvent.id })
		.from(stockEvent)
		.where(and(eq(stockEvent.householdId, scope.householdId), eq(stockEvent.requestId, requestId)))
	return found !== undefined
}
