import { and, eq, isNull, sql } from 'drizzle-orm'
import type { StockedItemDto } from '../../shared/api'
import { type ItemId, type LotId, newStockEventId, toInstant } from '../../shared/ids'
import { type StockSource, allocateAll, allocateConsumption } from '../../shared/stock'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { item, lot, stockEvent, stockEventLine } from '../db/schema'
import {
	MAX_RETRIES,
	type Statements,
	findDuplicate,
	inIds,
	isCheckViolation,
	openLot,
	quantitiesQuery,
	withZeros,
} from './stockSupport'

export type ConsumeLine = { itemId: ItemId; amount: { quantity: number } | { all: true } }

export type ConsumeInput = { requestId: string; source: StockSource; lines: ConsumeLine[] }

export type ConsumeResult =
	| { kind: 'ok'; items: StockedItemDto[] }
	| { kind: 'duplicate'; items: StockedItemDto[] }
	| { kind: 'itemNotFound' }
	| { kind: 'insufficient_stock'; itemId: ItemId; available: number }
	| { kind: 'conflict' }

type Planned = { itemId: ItemId; lotId: LotId; take: number }

export async function consume(
	db: Db,
	scope: HouseholdScope,
	input: ConsumeInput,
	now: Date,
): Promise<ConsumeResult> {
	const itemIds = input.lines.map((line) => line.itemId)
	if (new Set(itemIds).size !== itemIds.length) throw new Error('consume received the same item twice')
	const at = toInstant(now)
	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		const [found, lots] = await db.batch([
			db
				.select({ id: item.id })
				.from(item)
				.where(
					and(eq(item.householdId, scope.householdId), isNull(item.archivedAt), sql`${item.id} IN ${inIds(itemIds)}`),
				),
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
				.where(and(eq(lot.householdId, scope.householdId), sql`${lot.itemId} IN ${inIds(itemIds)}`, openLot)),
		])
		if (found.length !== itemIds.length) {
			const duplicate = await findDuplicate(db, scope, input.requestId)
			return duplicate ? { kind: 'duplicate', items: duplicate } : { kind: 'itemNotFound' }
		}

		const plan: Planned[] = []
		for (const line of input.lines) {
			const itemLots = lots.filter((l) => l.itemId === line.itemId)
			if ('all' in line.amount) {
				for (const { lotId, take } of allocateAll(itemLots)) plan.push({ itemId: line.itemId, lotId, take })
				continue
			}
			const allocation = allocateConsumption(itemLots, line.amount.quantity)
			if (allocation.kind === 'insufficient_stock') {
				const duplicate = await findDuplicate(db, scope, input.requestId)
				if (duplicate) return { kind: 'duplicate', items: duplicate }
				return { kind: 'insufficient_stock', itemId: line.itemId, available: allocation.available }
			}
			for (const { lotId, take } of allocation.takes) plan.push({ itemId: line.itemId, lotId, take })
		}
		if (plan.length === 0) return { kind: 'ok', items: withZeros(itemIds, []) }

		const eventId = newStockEventId()
		const statements: Statements = [
			db.insert(stockEvent).values({
				id: eventId,
				householdId: scope.householdId,
				actorUserId: scope.userId,
				requestId: input.requestId,
				source: input.source,
				createdAt: at,
			}),
			...plan.map(({ lotId, take }) =>
				db
					.update(lot)
					.set({ remaining: sql`${lot.remaining} - ${take}` })
					.where(and(eq(lot.id, lotId), eq(lot.householdId, scope.householdId))),
			),
			...plan.map(({ itemId, lotId, take }) =>
				db.insert(stockEventLine).values({
					eventId,
					householdId: scope.householdId,
					itemId,
					lotId,
					delta: -take,
					reason: 'consume',
				}),
			),
			quantitiesQuery(db, scope, itemIds),
		]
		try {
			const results = await db.batch(statements)
			return { kind: 'ok', items: withZeros(itemIds, results[results.length - 1] as StockedItemDto[]) }
		} catch (error) {
			const duplicate = await findDuplicate(db, scope, input.requestId)
			if (duplicate) return { kind: 'duplicate', items: duplicate }
			if (!isCheckViolation(error)) throw error
		}
	}
	return { kind: 'conflict' }
}
