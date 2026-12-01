import { invitationIdSchema } from '../../shared/ids'
import type {
	AcceptInvitationError,
	CreateInvitationResponse,
	MeResponse,
} from '../../shared/api'
import type { HouseholdScope } from '../auth/scope'
import type { Principal } from '../auth/session'
import { acceptInvitation } from '../commands/acceptInvitation'
import { createInvitation } from '../commands/createInvitation'
import { revokeInvitation } from '../commands/revokeInvitation'
import { findHouseholdDto } from '../db/repo/households'
import type { Ctx } from './route'

export async function createInvitationRoute(c: Ctx, scope: HouseholdScope) {
	const { id, token, expiresAt } = await createInvitation(c.var.db, scope, c.var.deps.now())
	const body: CreateInvitationResponse = {
		id,
		url: `${new URL(c.req.url).origin}/invite/${token}`,
		expiresAt,
	}
	return c.json(body, 201)
}

export async function revokeInvitationRoute(c: Ctx, scope: HouseholdScope) {
	const id = invitationIdSchema.safeParse(c.req.param('id'))
	if (!id.success) return c.json({ error: 'not_found' }, 404)
	const result = await revokeInvitation(c.var.db, scope, id.data, c.var.deps.now())
	if (result === 'notFound') return c.json({ error: 'not_found' }, 404)
	if (result === 'used') return c.json({ error: 'invitation_used' }, 409)
	return c.body(null, 204)
}

export async function acceptInvitationRoute(c: Ctx, principal: Principal) {
	const result = await acceptInvitation(c.var.db, principal.user.id, c.req.param('token') ?? '', c.var.deps.now())
	if (result.kind === 'alreadyMember') {
		const body: AcceptInvitationError = { error: 'already_member' }
		return c.json(body, 409)
	}
	if (result.kind === 'unavailable') {
		const body: AcceptInvitationError = { error: 'invitation_unavailable', reason: result.reason }
		return c.json(body, result.reason === 'not_found' ? 404 : 409)
	}
	const household = await findHouseholdDto(c.var.db, result.householdId)
	if (!household) throw new Error('household missing after accept')
	const body: MeResponse = { kind: 'member', user: principal.user, household }
	return c.json(body)
}
