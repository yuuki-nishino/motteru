import { and, eq, exists, sql } from 'drizzle-orm'
import type { CategoryDto } from '../../shared/api'
import { type CategoryId, newCategoryId, toInstant } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { category, item } from '../db/schema'

const columns = { id: category.id, name: category.name, sortOrder: category.sortOrder }

export async function createCategory(db: Db, scope: HouseholdScope, name: string): Promise<CategoryDto> {
	const [created] = await db
		.insert(category)
		.values({
			id: newCategoryId(),
			householdId: scope.householdId,
			name,
			sortOrder: sql`(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM category WHERE household_id = ${scope.householdId})`,
		})
		.returning(columns)
	if (!created) throw new Error('category insert returned no row')
	return created
}

export async function renameCategory(
	db: Db,
	scope: HouseholdScope,
	id: CategoryId,
	name: string,
): Promise<CategoryDto | null> {
	const [renamed] = await db
		.update(category)
		.set({ name })
		.where(and(eq(category.id, id), eq(category.householdId, scope.householdId)))
		.returning(columns)
	return renamed ?? null
}

export type DeleteCategoryResult = 'deleted' | 'notFound' | 'invalidTarget'

export async function deleteCategory(
	db: Db,
	scope: HouseholdScope,
	id: CategoryId,
	moveTo: CategoryId,
	now: Date,
): Promise<DeleteCategoryResult> {
	if (id === moveTo) return 'invalidTarget'
	const inHousehold = (categoryId: CategoryId) =>
		and(eq(category.id, categoryId), eq(category.householdId, scope.householdId))
	const targetExists = exists(db.select({ one: sql`1` }).from(category).where(inHousehold(moveTo)))
	const [, deleted] = await db.batch([
		db
			.update(item)
			.set({ categoryId: moveTo, updatedAt: toInstant(now) })
			.where(and(eq(item.householdId, scope.householdId), eq(item.categoryId, id), targetExists)),
		db
			.delete(category)
			.where(and(inHousehold(id), targetExists))
			.returning({ id: category.id }),
	])
	if (deleted.length > 0) return 'deleted'
	const source = await db.select({ id: category.id }).from(category).where(inHousehold(id)).get()
	return source ? 'invalidTarget' : 'notFound'
}
