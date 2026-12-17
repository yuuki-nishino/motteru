import type { Context, MiddlewareHandler } from 'hono'
import { type HouseholdScope, scopeFor } from '../auth/scope'
import { type Principal, findPrincipal, sessionToken } from '../auth/session'
import type { AppEnv } from '../app-env'
import type { CategoryId, HouseholdId, InvitationId, ItemId, LotId, ShoppingListEntryId, StoreId } from '../../shared/ids'

export type Ctx = Context<AppEnv>
type Reply = Response | Promise<Response>

export type VictimIds = {
	householdId: HouseholdId
	invitationId: InvitationId
	categoryId: CategoryId
	otherCategoryId: CategoryId
	storeId: StoreId
	itemId: ItemId
	lotId: LotId
	entryId: ShoppingListEntryId
}

export type Denial = 'caller-scoped' | ((victim: VictimIds) => string)

type Base = { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string }

export type RouteDef = Base &
	(
		| { access: 'public'; handler: (c: Ctx) => Reply }
		| { access: 'user'; handler: (c: Ctx, principal: Principal) => Reply }
		| {
			access: 'household'
			handler: (c: Ctx, scope: HouseholdScope) => Reply
			denial: Denial
			denialBody?: (victim: VictimIds) => unknown
		}
	)

export const guard =
	(route: RouteDef): MiddlewareHandler<AppEnv> =>
	async (c) => {
		if (route.access === 'public') return route.handler(c)
		const token = sessionToken(c)
		const principal = token ? await findPrincipal(c.var.db, token, c.var.deps.now()) : null
		if (!principal) return c.json({ error: 'unauthenticated' }, 401)
		if (route.access === 'user') return route.handler(c, principal)
		const scope = scopeFor(principal)
		if (!scope) return c.json({ error: 'not_found' }, 404)
		return route.handler(c, scope)
	}
