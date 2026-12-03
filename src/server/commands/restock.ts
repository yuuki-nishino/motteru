import { and, eq, isNull, sql } from 'drizzle-orm'
import type { StockedItemDto } from '../../shared/api'
import { type ItemId, type LocalDate, newLotId, newStockEventId, toInstant } from '../../shared/ids'
import { type StockSource, todayInTokyo } from '../../shared/stock'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { item, lot, stockEvent, stockEventLine } from '../db/schema'
import { findDuplicate, quantitiesQuery, withZeros } from './stockSupport'

export type RestockInput = {
	requestId: string
	source: StockSource
	itemId: ItemId
	quantity: number
	expiresOn: LocalDate | null
	purchasedOn?: LocalDate | undefined
}

export type RestockResult =
	| { kind: 'ok'; items: StockedItemDto[] }
	| { kind: 'duplicate'; items: StockedItemDto[] }
	| { kind: 'itemNotFound' }

export async function restock(
	db: Db,
	scope: HouseholdScope,
	input: RestockInput,
	now: Date,
): Promise<RestockResult> {
	const at = toInstant(now)
	const eventId = newStockEventId()
	const lotId = newLotId()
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
						purchasedOn: sql<string>`${input.purchasedOn ?? todayInTokyo(now)}`.as('purchased_on'),
						createdAt: sql<string>`${at}`.as('created_at'),
					})
					.from(item)
					.where(and(eq(item.id, input.itemId), eq(item.householdId, scope.householdId), isNull(item.archivedAt))),
			),
			db.insert(stockEventLine).values({
				eventId,
				householdId: scope.householdId,
				itemId: input.itemId,
				lotId,
				delta: input.quantity,
				reason: 'restock',
			}),
			quantitiesQuery(db, scope, [input.itemId]),
		])
		return { kind: 'ok', items: withZeros([input.itemId], results[3]) }
	} catch (error) {
		const duplicate = await findDuplicate(db, scope, input.requestId)
		if (duplicate) return { kind: 'duplicate', items: duplicate }
		const found = await db
			.select({ id: item.id })
			.from(item)
			.where(and(eq(item.id, input.itemId), eq(item.householdId, scope.householdId), isNull(item.archivedAt)))
			.get()
		if (!found) return { kind: 'itemNotFound' }
		throw error
	}
}
