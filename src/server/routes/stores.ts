import { nameRequestSchema } from '../../shared/api'
import { storeIdSchema } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import { createStore, deleteStore, renameStore } from '../commands/stores'
import type { Ctx } from './route'

export async function createStoreRoute(c: Ctx, scope: HouseholdScope) {
	const input = nameRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	return c.json(await createStore(c.var.db, scope, input.data.name), 201)
}

export async function renameStoreRoute(c: Ctx, scope: HouseholdScope) {
	const id = storeIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	const input = nameRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const renamed = await renameStore(c.var.db, scope, id.data, input.data.name)
	return renamed ? c.json(renamed) : c.json({ error: 'not_found' }, 404)
}

export async function deleteStoreRoute(c: Ctx, scope: HouseholdScope) {
	const id = storeIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	return (await deleteStore(c.var.db, scope, id.data, c.var.deps.now()))
		? c.body(null, 204)
		: c.json({ error: 'not_found' }, 404)
}
