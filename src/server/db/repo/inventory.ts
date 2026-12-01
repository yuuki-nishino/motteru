import { and, asc, eq, isNull } from 'drizzle-orm'
import type { InventoryResponse } from '../../../shared/api'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { category, item, store } from '../schema'

export const itemColumns = {
	id: item.id,
	name: item.name,
	unit: item.unit,
	categoryId: item.categoryId,
	usualStoreId: item.usualStoreId,
	minQuantity: item.minQuantity,
}

export async function getInventory(db: Db, scope: HouseholdScope): Promise<InventoryResponse> {
	const [items, categories, stores] = await db.batch([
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
	])
	return { items: items.map((row) => ({ ...row, quantity: 0 })), categories, stores }
}
