import { and, eq } from 'drizzle-orm'
import { type InvitationId, toInstant } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { invitation } from '../db/schema'

export type RevokeResult = 'revoked' | 'notFound' | 'used'

export async function revokeInvitation(
	db: Db,
	scope: HouseholdScope,
	invitationId: InvitationId,
	now: Date,
): Promise<RevokeResult> {
	const inScope = and(eq(invitation.id, invitationId), eq(invitation.householdId, scope.householdId))
	const updated = await db
		.update(invitation)
		.set({ state: 'revoked', revokedAt: toInstant(now) })
		.where(and(inScope, eq(invitation.state, 'pending')))
		.returning({ id: invitation.id })
	if (updated.length > 0) return 'revoked'
	const current = await db.select({ state: invitation.state }).from(invitation).where(inScope).get()
	if (!current) return 'notFound'
	return current.state === 'accepted' ? 'used' : 'revoked'
}
