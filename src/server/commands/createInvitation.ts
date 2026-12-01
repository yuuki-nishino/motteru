import { type InvitationId, type Instant, newInvitationId, toInstant } from '../../shared/ids'
import type { HouseholdScope } from '../auth/scope'
import { hashToken, newToken } from '../auth/token'
import type { Db } from '../db/client'
import { invitation } from '../db/schema'

export const INVITATION_DAYS = 7

export async function createInvitation(
	db: Db,
	scope: HouseholdScope,
	now: Date,
): Promise<{ id: InvitationId; token: string; expiresAt: Instant }> {
	const id = newInvitationId()
	const token = newToken()
	const expiresAt = toInstant(new Date(now.getTime() + INVITATION_DAYS * 86_400_000))
	await db.insert(invitation).values({
		id,
		householdId: scope.householdId,
		tokenHash: await hashToken(token),
		createdBy: scope.userId,
		createdAt: toInstant(now),
		expiresAt,
		state: 'pending',
	})
	return { id, token, expiresAt }
}
