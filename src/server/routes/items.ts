import { itemIdSchema } from '../../shared/ids'
import { expiryEstimateResponseSchema, itemRequestSchema, itemStoreRequestSchema } from '../../shared/api'
import type { HouseholdScope } from '../auth/scope'
import { estimateExpiry } from '../ai/estimateExpiry'
import { archiveItem, changeItemStore, createItem, updateItem, type ItemWriteResult } from '../commands/items'
import { getInventory, getItemDetail } from '../db/repo/inventory'
import type { Ctx } from './route'
import { aiFor } from './proposals'

const failure = (c: Ctx, result: Exclude<ItemWriteResult, { kind: 'ok' }>) =>
	c.json({ error: result.kind === 'notFound' ? 'not_found' : result.kind }, 404)

export async function getInventoryRoute(c: Ctx, scope: HouseholdScope) {
	return c.json(await getInventory(c.var.db, scope))
}

export async function createItemRoute(c: Ctx, scope: HouseholdScope) {
	const input = itemRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await createItem(c.var.db, scope, input.data, c.var.deps.now())
	return result.kind === 'ok' ? c.json(result.item, 201) : failure(c, result)
}

export async function updateItemRoute(c: Ctx, scope: HouseholdScope) {
	const id = itemIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	const input = itemRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await updateItem(c.var.db, scope, id.data, input.data, c.var.deps.now())
	return result.kind === 'ok' ? c.json(result.item) : failure(c, result)
}

export async function changeItemStoreRoute(c: Ctx, scope: HouseholdScope) {
	const id = itemIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	const input = itemStoreRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await changeItemStore(c.var.db, scope, id.data, input.data.usualStoreId, c.var.deps.now())
	return result.kind === 'ok' ? c.json(result.item) : failure(c, result)
}

export async function archiveItemRoute(c: Ctx, scope: HouseholdScope) {
	const id = itemIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	return (await archiveItem(c.var.db, scope, id.data, c.var.deps.now()))
		? c.body(null, 204)
		: c.json({ error: 'not_found' }, 404)
}

export async function getItemRoute(c: Ctx, scope: HouseholdScope) {
	const id = itemIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	const detail = await getItemDetail(c.var.db, scope, id.data)
	return detail ? c.json(detail) : c.json({ error: 'not_found' }, 404)
}

export async function getExpiryEstimateRoute(c: Ctx, scope: HouseholdScope) {
	const id = itemIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	const ai = await aiFor(c).catch(() => null)
	if (!ai) return c.json({ error: 'invalid_request' }, 400)
	const estimate = await estimateExpiry(c.var.db, scope, ai, id.data, c.var.deps.now())
	return estimate ? c.json(expiryEstimateResponseSchema.parse(estimate)) : c.json({ error: 'not_found' }, 404)
}
