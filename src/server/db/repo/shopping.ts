import { and, asc, desc, eq, gte, isNull, sql } from 'drizzle-orm'
import type { ShoppingResponse } from '../../../shared/api'
import { toInstant } from '../../../shared/ids'
import { BOUGHT_VISIBLE_HOURS } from '../../../shared/stock'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { item, shoppingListEntry, stockEvent, store, user } from '../schema'

const HOUR_MS = 60 * 60 * 1000

// 「買った」にした項目が、リストに取り消し線で残る時間の境目。
export const boughtVisibleSince = (now: Date) => toInstant(new Date(now.getTime() - BOUGHT_VISIBLE_HOURS * HOUR_MS))

export async function getShopping(db: Db, scope: HouseholdScope, now: Date): Promise<ShoppingResponse> {
	const columns = {
		id: shoppingListEntry.id,
		itemId: shoppingListEntry.itemId,
		name: item.name,
		unit: item.unit,
		quantity: shoppingListEntry.quantity,
		itemQuantity: sql<number>`COALESCE((SELECT SUM(open_lot.remaining) FROM lot AS open_lot WHERE open_lot.household_id = item.household_id AND open_lot.item_id = item.id AND open_lot.remaining > 0), 0)`.mapWith(Number),
		minQuantity: item.minQuantity,
		storeId: item.usualStoreId,
		state: shoppingListEntry.state,
		boughtAt: shoppingListEntry.boughtAt,
		boughtBy: user.displayName,
	}
	const entries = (state: 'open' | 'bought', ...extra: ReturnType<typeof gte>[]) =>
		db
			.select(columns)
			.from(shoppingListEntry)
			.innerJoin(item, and(eq(item.householdId, shoppingListEntry.householdId), eq(item.id, shoppingListEntry.itemId)))
			.leftJoin(
				stockEvent,
				and(eq(stockEvent.householdId, shoppingListEntry.householdId), eq(stockEvent.id, shoppingListEntry.eventId)),
			)
			.leftJoin(user, eq(user.id, stockEvent.actorUserId))
			.where(
				and(
					eq(shoppingListEntry.householdId, scope.householdId),
					eq(shoppingListEntry.state, state),
					isNull(item.archivedAt),
					...extra,
				),
			)
	const cutoff = boughtVisibleSince(now)
	const [open, bought, stores] = await db.batch([
		entries('open').orderBy(asc(shoppingListEntry.addedAt), asc(shoppingListEntry.id)),
		entries('bought', gte(shoppingListEntry.boughtAt, cutoff)).orderBy(
			desc(shoppingListEntry.boughtAt),
			asc(shoppingListEntry.id),
		),
		db
			.select({ id: store.id, name: store.name, sortOrder: store.sortOrder })
			.from(store)
			.where(eq(store.householdId, scope.householdId))
			.orderBy(asc(store.sortOrder)),
	])
	return { entries: [...open, ...bought], stores }
}
