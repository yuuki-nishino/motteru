import { and, eq, sql } from 'drizzle-orm'
import type { StoreDto } from '../../shared/api'
import { type StoreId, newStoreId, toInstant } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { item, store } from '../db/schema'

const columns = { id: store.id, name: store.name, sortOrder: store.sortOrder }

export async function createStore(db: Db, scope: HouseholdScope, name: string): Promise<StoreDto> {
	const [created] = await db
		.insert(store)
		.values({
			id: newStoreId(),
			householdId: scope.householdId,
			name,
			sortOrder: sql`(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM store WHERE household_id = ${scope.householdId})`,
		})
		.returning(columns)
	if (!created) throw new Error('store insert returned no row')
	return created
}

export async function renameStore(
	db: Db,
	scope: HouseholdScope,
	id: StoreId,
	name: string,
): Promise<StoreDto | null> {
	const [renamed] = await db
		.update(store)
		.set({ name })
		.where(and(eq(store.id, id), eq(store.householdId, scope.householdId)))
		.returning(columns)
	return renamed ?? null
}

export async function deleteStore(db: Db, scope: HouseholdScope, id: StoreId, now: Date): Promise<boolean> {
	const [, deleted] = await db.batch([
		db
			.update(item)
			.set({ usualStoreId: null, updatedAt: toInstant(now) })
			.where(and(eq(item.householdId, scope.householdId), eq(item.usualStoreId, id))),
		db
			.delete(store)
			.where(and(eq(store.id, id), eq(store.householdId, scope.householdId)))
			.returning({ id: store.id }),
	])
	return deleted.length > 0
}
