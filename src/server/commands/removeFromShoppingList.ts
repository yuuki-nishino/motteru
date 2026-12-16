import { and, eq } from 'drizzle-orm'
import type { ShoppingListEntryId } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { shoppingListEntry } from '../db/schema'

export type RemoveFromShoppingResult = 'ok' | 'entryNotFound'

export async function removeFromShoppingList(
	db: Db,
	scope: HouseholdScope,
	entryId: ShoppingListEntryId,
): Promise<RemoveFromShoppingResult> {
	const removed = await db
		.delete(shoppingListEntry)
		.where(and(eq(shoppingListEntry.id, entryId), eq(shoppingListEntry.householdId, scope.householdId)))
		.returning({ id: shoppingListEntry.id })
	return removed.length > 0 ? 'ok' : 'entryNotFound'
}
