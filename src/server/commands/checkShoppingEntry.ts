import { and, eq } from 'drizzle-orm'
import type { StockedItemDto } from '../../shared/api'
import type { LocalDate, ShoppingListEntryId } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { shoppingListEntry } from '../db/schema'
import { restock } from './restock'

export type CheckShoppingResult =
	| { kind: 'ok'; items: StockedItemDto[] }
	| { kind: 'duplicate'; items: StockedItemDto[] }
	| { kind: 'entryNotFound' }
	| { kind: 'alreadyBought' }

const findEntry = (db: Db, scope: HouseholdScope, entryId: ShoppingListEntryId) =>
	db
		.select({ itemId: shoppingListEntry.itemId, state: shoppingListEntry.state })
		.from(shoppingListEntry)
		.where(and(eq(shoppingListEntry.id, entryId), eq(shoppingListEntry.householdId, scope.householdId)))
		.get()

export async function checkShoppingEntry(
	db: Db,
	scope: HouseholdScope,
	input: { entryId: ShoppingListEntryId; quantity: number; expiresOn: LocalDate | null; requestId: string },
	now: Date,
): Promise<CheckShoppingResult> {
	const entry = await findEntry(db, scope, input.entryId)
	if (!entry) return { kind: 'entryNotFound' }
	const result = await restock(
		db,
		scope,
		{
			requestId: input.requestId,
			source: 'shopping',
			itemId: entry.itemId,
			quantity: input.quantity,
			expiresOn: input.expiresOn,
			entryId: input.entryId,
		},
		now,
	)
	if (result.kind === 'ok' || result.kind === 'duplicate') return result
	const current = result.kind === 'entryNotOpen' ? await findEntry(db, scope, input.entryId) : undefined
	return current?.state === 'bought' ? { kind: 'alreadyBought' } : { kind: 'entryNotFound' }
}
