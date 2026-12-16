import { todayInTokyo } from '../../shared/stock'
import type { HouseholdScope } from '../auth/scope'
import { getHome } from '../db/repo/home'
import type { Ctx } from './route'

export async function getHomeRoute(c: Ctx, scope: HouseholdScope) {
	return c.json(await getHome(c.var.db, scope, todayInTokyo(c.var.deps.now())))
}
