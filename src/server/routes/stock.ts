import { adjustLotRequestSchema, consumeRequestSchema, restockRequestSchema } from '../../shared/api'
import { lotIdSchema } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import { adjustLot } from '../commands/adjustLot'
import { consume } from '../commands/consume'
import { restock } from '../commands/restock'
import { getItemDetail } from '../db/repo/inventory'
import type { Ctx } from './route'

const readJson = (c: Ctx) => c.req.json().catch(() => null)

export async function restockRoute(c: Ctx, scope: HouseholdScope) {
	const input = restockRequestSchema.safeParse(await readJson(c))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await restock(c.var.db, scope, { ...input.data, source: 'manual' }, c.var.deps.now())
	return result.kind === 'ok' || result.kind === 'duplicate'
		? c.json({ items: result.items })
		: c.json({ error: 'itemNotFound' }, 404)
}

export async function consumeRoute(c: Ctx, scope: HouseholdScope) {
	const input = consumeRequestSchema.safeParse(await readJson(c))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const lines = input.data.lines.map((line) => ({
		itemId: line.itemId,
		amount: 'all' in line ? ({ all: true } as const) : { quantity: line.quantity },
	}))
	const result = await consume(c.var.db, scope, { requestId: input.data.requestId, source: 'manual', lines }, c.var.deps.now())
	switch (result.kind) {
		case 'ok':
		case 'duplicate':
			return c.json({ items: result.items })
		case 'itemNotFound':
			return c.json({ error: 'itemNotFound' }, 404)
		case 'insufficient_stock':
			return c.json({ error: 'insufficient_stock', itemId: result.itemId, available: result.available }, 409)
		case 'conflict':
			return c.json({ error: 'conflict' }, 409)
	}
}

export async function adjustLotRoute(c: Ctx, scope: HouseholdScope) {
	const id = lotIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'lotNotFound' }, 404)
	const input = adjustLotRequestSchema.safeParse(await readJson(c))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await adjustLot(c.var.db, scope, { ...input.data, lotId: id.data }, c.var.deps.now())
	if (result.kind === 'lotNotFound') return c.json({ error: 'lotNotFound' }, 404)
	if (result.kind === 'conflict') return c.json({ error: 'conflict' }, 409)
	const detail = await getItemDetail(c.var.db, scope, result.itemId)
	return detail ? c.json(detail) : c.json({ error: 'lotNotFound' }, 404)
}
