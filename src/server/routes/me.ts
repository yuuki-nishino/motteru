import type { MeResponse } from '../../shared/api'
import type { Principal } from '../auth/session'
import type { Ctx } from './route'

export function getMe(c: Ctx, principal: Principal) {
	const body: MeResponse = principal.household
		? { kind: 'member', user: principal.user, household: principal.household }
		: { kind: 'needsHousehold', user: principal.user }
	return c.json(body)
}
