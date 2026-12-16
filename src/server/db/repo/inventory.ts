import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { InventoryResponse, ItemDetailResponse } from '../../../shared/api'
import type { ItemId, LocalDate } from '../../../shared/ids'
import { lotOrder } from '../../../shared/stock'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { category, item, lot, store } from '../schema'

export const itemColumns = {
	id: item.id,
	name: item.name,
	unit: item.unit,
	categoryId: item.categoryId,
	usualStoreId: item.usualStoreId,
	minQuantity: item.minQuantity,
}

export async function getInventory(db: Db, scope: HouseholdScope): Promise<InventoryResponse> {
	const [items, categories, stores, stocks] = await db.batch([
		db
			.select(itemColumns)
			.from(item)
			.where(and(eq(item.householdId, scope.householdId), isNull(item.archivedAt))),
		db
			.select({ id: category.id, name: category.name, sortOrder: category.sortOrder })
			.from(category)
			.where(eq(category.householdId, scope.householdId))
			.orderBy(asc(category.sortOrder)),
		db
			.select({ id: store.id, name: store.name, sortOrder: store.sortOrder })
			.from(store)
			.where(eq(store.householdId, scope.householdId))
			.orderBy(asc(store.sortOrder)),
		db
			.select({
				itemId: lot.itemId,
				quantity: sql<number>`SUM(${lot.remaining})`.mapWith(Number),
				nearestExpiresOn: sql<LocalDate | null>`MIN(${lot.expiresOn})`,
			})
			.from(lot)
			.where(and(eq(lot.householdId, scope.householdId), sql`${lot.remaining} > 0`))
			.groupBy(lot.itemId),
	])
	const stockOf = new Map(stocks.map((row) => [row.itemId, row]))
	return {
		items: items.map((row) => ({
			...row,
			quantity: stockOf.get(row.id)?.quantity ?? 0,
			nearestExpiresOn: stockOf.get(row.id)?.nearestExpiresOn ?? null,
		})),
		categories,
		stores,
	}
}

export async function getItemDetail(
	db: Db,
	scope: HouseholdScope,
	itemId: ItemId,
): Promise<ItemDetailResponse | null> {
	const [[found], lots] = await db.batch([
		db
			.select({
				...itemColumns,
				onList: sql<boolean>`EXISTS (SELECT 1 FROM shopping_list_entry AS listed WHERE listed.household_id = item.household_id AND listed.item_id = item.id AND listed.state = 'open')`.mapWith(Boolean),
			})
			.from(item)
			.where(and(eq(item.id, itemId), eq(item.householdId, scope.householdId), isNull(item.archivedAt))),
		db
			.select({
				id: lot.id,
				purchasedOn: lot.purchasedOn,
				expiresOn: lot.expiresOn,
				remaining: lot.remaining,
				initialQuantity: lot.initialQuantity,
				createdAt: lot.createdAt,
			})
			.from(lot)
			.where(and(eq(lot.householdId, scope.householdId), eq(lot.itemId, itemId), sql`${lot.remaining} > 0`)),
	])
	if (!found) return null
	const ordered = lotOrder(lots)
	const { onList, ...itemFields } = found
	return {
		item: itemFields,
		onList,
		quantity: ordered.reduce((sum, row) => sum + row.remaining, 0),
		nearestExpiresOn: ordered[0]?.expiresOn ?? null,
		lots: ordered.map(({ createdAt: _createdAt, ...row }) => row),
	}
}
