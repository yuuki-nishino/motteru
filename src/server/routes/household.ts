import { type HouseholdDto, type MeResponse, createHouseholdRequestSchema, renameHouseholdRequestSchema } from '../../shared/api'
import type { HouseholdScope } from '../auth/scope'
import type { Principal } from '../auth/session'
import { createHousehold } from '../commands/createHousehold'
import { renameHousehold } from '../commands/renameHousehold'
import { getHousehold } from '../db/repo/households'
import type { Ctx } from './route'

export async function getHouseholdRoute(c: Ctx, scope: HouseholdScope) {
	const body = await getHousehold(c.var.db, scope, c.var.deps.now())
	return body ? c.json(body) : c.json({ error: 'not_found' }, 404)
}

export async function createHouseholdRoute(c: Ctx, principal: Principal) {
	const input = createHouseholdRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const result = await createHousehold(c.var.db, principal.user.id, input.data.name, c.var.deps.now())
	if (result.kind === 'alreadyMember') return c.json({ error: 'already_member' }, 409)
	const body: MeResponse = {
		kind: 'member',
		user: principal.user,
		household: { id: result.householdId, name: input.data.name, timeZone: 'Asia/Tokyo' },
	}
	return c.json(body, 201)
}

export async function renameHouseholdRoute(c: Ctx, scope: HouseholdScope) {
	const input = renameHouseholdRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	await renameHousehold(c.var.db, scope, input.data.name)
	const body: HouseholdDto = { id: scope.householdId, name: input.data.name, timeZone: 'Asia/Tokyo' }
	return c.json(body)
}
