import { nameRequestSchema } from '../../shared/api'
import { categoryIdSchema } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import { createCategory, deleteCategory, renameCategory } from '../commands/categories'
import type { Ctx } from './route'

export async function createCategoryRoute(c: Ctx, scope: HouseholdScope) {
	const input = nameRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	return c.json(await createCategory(c.var.db, scope, input.data.name), 201)
}

export async function renameCategoryRoute(c: Ctx, scope: HouseholdScope) {
	const id = categoryIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	const input = nameRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const renamed = await renameCategory(c.var.db, scope, id.data, input.data.name)
	return renamed ? c.json(renamed) : c.json({ error: 'not_found' }, 404)
}

export async function deleteCategoryRoute(c: Ctx, scope: HouseholdScope) {
	const id = categoryIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	const moveTo = categoryIdSchema.safeParse(c.req.query('moveTo'))
	if (!moveTo.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await deleteCategory(c.var.db, scope, id.data, moveTo.data, c.var.deps.now())
	if (result === 'notFound') return c.json({ error: 'not_found' }, 404)
	if (result === 'invalidTarget') return c.json({ error: 'invalid_move_target' }, 400)
	return c.body(null, 204)
}
