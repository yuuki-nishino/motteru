import { addToShoppingRequestSchema, checkShoppingRequestSchema } from '../../shared/api'
import { shoppingListEntryIdSchema } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import { addToShoppingList } from '../commands/addToShoppingList'
import { checkShoppingEntry } from '../commands/checkShoppingEntry'
import { removeFromShoppingList } from '../commands/removeFromShoppingList'
import { getShopping } from '../db/repo/shopping'
import type { Ctx } from './route'

export async function getShoppingRoute(c: Ctx, scope: HouseholdScope) {
	return c.json(await getShopping(c.var.db, scope, c.var.deps.now()))
}

export async function addToShoppingRoute(c: Ctx, scope: HouseholdScope) {
	const input = addToShoppingRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await addToShoppingList(c.var.db, scope, input.data.lines, c.var.deps.now())
	return result.kind === 'ok' ? c.json({ itemIds: result.itemIds }) : c.json({ error: 'itemNotFound' }, 404)
}

export async function removeFromShoppingRoute(c: Ctx, scope: HouseholdScope) {
	const id = shoppingListEntryIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'entryNotFound' }, 404)
	return (await removeFromShoppingList(c.var.db, scope, id.data)) === 'ok'
		? c.body(null, 204)
		: c.json({ error: 'entryNotFound' }, 404)
}

export async function checkShoppingRoute(c: Ctx, scope: HouseholdScope) {
	const id = shoppingListEntryIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'entryNotFound' }, 404)
	const input = checkShoppingRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await checkShoppingEntry(c.var.db, scope, { ...input.data, entryId: id.data }, c.var.deps.now())
	switch (result.kind) {
		case 'ok':
		case 'duplicate':
			return c.json({ items: result.items })
		case 'entryNotFound':
			return c.json({ error: 'entryNotFound' }, 404)
		case 'alreadyBought':
			return c.json({ error: 'alreadyBought' }, 409)
	}
}
