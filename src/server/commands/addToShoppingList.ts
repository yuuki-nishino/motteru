import { and, eq, isNull, sql } from 'drizzle-orm'
import type { ShoppingLine } from '../../shared/api'
import { type ItemId, newShoppingListEntryId, toInstant } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { item, shoppingListEntry } from '../db/schema'
import { type Statements, inIds } from './stockSupport'

export type AddToShoppingResult = { kind: 'ok'; itemIds: ItemId[] } | { kind: 'itemNotFound' }

export async function addToShoppingList(
	db: Db,
	scope: HouseholdScope,
	lines: readonly { itemId: ItemId; quantity: ShoppingLine['quantity'] }[],
	now: Date,
): Promise<AddToShoppingResult> {
	const found = await db
		.select({ id: item.id })
		.from(item)
		.where(
			and(
				eq(item.householdId, scope.householdId),
				isNull(item.archivedAt),
				sql`${item.id} IN ${inIds(lines.map((line) => line.itemId))}`,
			),
		)
	if (found.length !== new Set(lines.map((line) => line.itemId)).size) return { kind: 'itemNotFound' }
	const at = toInstant(now)
	const inserts = lines.map((line) =>
		db
			.insert(shoppingListEntry)
			.values({
				id: newShoppingListEntryId(),
				householdId: scope.householdId,
				itemId: line.itemId,
				quantity: line.quantity,
				addedBy: scope.userId,
				addedAt: at,
				state: 'open',
			})
			.onConflictDoNothing(),
	)
	await db.batch(inserts as unknown as Statements)
	return { kind: 'ok', itemIds: lines.map((line) => line.itemId) }
}
