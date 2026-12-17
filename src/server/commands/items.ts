import { and, eq, isNull, sql } from 'drizzle-orm'
import type { ItemDto, ItemFields } from '../../shared/api'
import { type ItemId, type StoreId, newItemId, toInstant } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { itemColumns } from '../db/repo/inventory'
import { category, item, store } from '../db/schema'

export type ItemWriteResult =
	| { kind: 'ok'; item: ItemDto }
	| { kind: 'notFound' }
	| { kind: 'categoryNotFound' }
	| { kind: 'storeNotFound' }

async function missingReference(db: Db, scope: HouseholdScope, fields: ItemFields) {
	const [[foundCategory], [foundStore]] = await db.batch([
		db
			.select({ id: category.id })
			.from(category)
			.where(and(eq(category.id, fields.categoryId), eq(category.householdId, scope.householdId))),
		db
			.select({ id: store.id })
			.from(store)
			.where(
				and(
					fields.usualStoreId ? eq(store.id, fields.usualStoreId) : sql`0`,
					eq(store.householdId, scope.householdId),
				),
			),
	])
	if (!foundCategory) return 'categoryNotFound' as const
	if (fields.usualStoreId && !foundStore) return 'storeNotFound' as const
	return null
}

export async function createItem(
	db: Db,
	scope: HouseholdScope,
	fields: ItemFields,
	now: Date,
): Promise<ItemWriteResult> {
	const at = toInstant(now)
	try {
		const [created] = await db
			.insert(item)
			.values({ id: newItemId(), householdId: scope.householdId, ...fields, createdAt: at, updatedAt: at })
			.returning(itemColumns)
		if (!created) throw new Error('item insert returned no row')
		return { kind: 'ok', item: created }
	} catch (error) {
		const missing = await missingReference(db, scope, fields)
		if (missing) return { kind: missing }
		throw error
	}
}

export async function updateItem(
	db: Db,
	scope: HouseholdScope,
	id: ItemId,
	fields: ItemFields,
	now: Date,
): Promise<ItemWriteResult> {
	try {
		const [updated] = await db
			.update(item)
			.set({ ...fields, updatedAt: toInstant(now) })
			.where(and(eq(item.id, id), eq(item.householdId, scope.householdId), isNull(item.archivedAt)))
			.returning(itemColumns)
		return updated ? { kind: 'ok', item: updated } : { kind: 'notFound' }
	} catch (error) {
		const missing = await missingReference(db, scope, fields)
		if (missing) return { kind: missing }
		throw error
	}
}

export async function changeItemStore(
	db: Db,
	scope: HouseholdScope,
	id: ItemId,
	usualStoreId: StoreId | null,
	now: Date,
): Promise<ItemWriteResult> {
	try {
		const [updated] = await db
			.update(item)
			.set({ usualStoreId, updatedAt: toInstant(now) })
			.where(and(eq(item.id, id), eq(item.householdId, scope.householdId), isNull(item.archivedAt)))
			.returning(itemColumns)
		return updated ? { kind: 'ok', item: updated } : { kind: 'notFound' }
	} catch (error) {
		const [found] = usualStoreId
			? await db
					.select({ id: store.id })
					.from(store)
					.where(and(eq(store.id, usualStoreId), eq(store.householdId, scope.householdId)))
			: []
		if (usualStoreId && !found) return { kind: 'storeNotFound' }
		throw error
	}
}

export async function archiveItem(db: Db, scope: HouseholdScope, id: ItemId, now: Date): Promise<boolean> {
	const archived = await db
		.update(item)
		.set({ archivedAt: sql`COALESCE(${item.archivedAt}, ${toInstant(now)})` })
		.where(and(eq(item.id, id), eq(item.householdId, scope.householdId)))
		.returning({ id: item.id })
	return archived.length > 0
}
