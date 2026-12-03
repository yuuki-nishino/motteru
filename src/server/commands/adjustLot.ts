import { and, eq, isNull, sql } from 'drizzle-orm'
import { type ItemId, type LocalDate, type LotId, newStockEventId, toInstant } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { item, lot, stockEvent, stockEventLine } from '../db/schema'
import { MAX_RETRIES, eventExists, findDuplicate, isCheckViolation } from './stockSupport'

export type AdjustLotInput = {
	requestId: string
	lotId: LotId
	remaining: number
	expiresOn: LocalDate | null
}

export type AdjustLotResult =
	| { kind: 'ok'; itemId: ItemId }
	| { kind: 'duplicate'; itemId: ItemId }
	| { kind: 'lotNotFound' }
	| { kind: 'conflict' }

export async function adjustLot(
	db: Db,
	scope: HouseholdScope,
	input: AdjustLotInput,
	now: Date,
): Promise<AdjustLotResult> {
	const ownLot = and(eq(lot.id, input.lotId), eq(lot.householdId, scope.householdId))
	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		const [current] = await db
			.select({ itemId: lot.itemId, remaining: lot.remaining, expiresOn: lot.expiresOn })
			.from(lot)
			.innerJoin(item, and(eq(item.householdId, lot.householdId), eq(item.id, lot.itemId)))
			.where(and(ownLot, isNull(item.archivedAt)))
		if (!current) return { kind: 'lotNotFound' }

		if (await eventExists(db, scope, input.requestId)) return { kind: 'duplicate', itemId: current.itemId }

		if (current.remaining === input.remaining) {
			if (current.expiresOn === input.expiresOn) return { kind: 'ok', itemId: current.itemId }
			try {
				await db.batch([
					db.insert(stockEvent).values({
						id: newStockEventId(),
						householdId: scope.householdId,
						actorUserId: scope.userId,
						requestId: input.requestId,
						source: 'manual',
						createdAt: toInstant(now),
					}),
					db.update(lot).set({ expiresOn: input.expiresOn }).where(ownLot),
				])
				return { kind: 'ok', itemId: current.itemId }
			} catch (error) {
				if (await eventExists(db, scope, input.requestId)) return { kind: 'duplicate', itemId: current.itemId }
				throw error
			}
		}

		const eventId = newStockEventId()
		try {
			await db.batch([
				db.insert(stockEvent).values({
					id: eventId,
					householdId: scope.householdId,
					actorUserId: scope.userId,
					requestId: input.requestId,
					source: 'manual',
					createdAt: toInstant(now),
				}),
				db.insert(stockEventLine).select(
					db
						.select({
							eventId: sql<string>`${eventId}`.as('event_id'),
							householdId: lot.householdId,
							itemId: lot.itemId,
							lotId: lot.id,
							delta: sql<number>`${input.remaining} - ${lot.remaining}`.as('delta'),
							reason: sql<string>`'adjust'`.as('reason'),
						})
						.from(lot)
						.where(ownLot),
				),
				db.update(lot).set({ remaining: input.remaining, expiresOn: input.expiresOn }).where(ownLot),
			])
			return { kind: 'ok', itemId: current.itemId }
		} catch (error) {
			if (await findDuplicate(db, scope, input.requestId)) return { kind: 'duplicate', itemId: current.itemId }
			if (!isCheckViolation(error)) throw error
		}
	}
	return { kind: 'conflict' }
}
