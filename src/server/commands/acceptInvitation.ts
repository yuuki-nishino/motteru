import { and, eq, gt, sql } from 'drizzle-orm'
import { type HouseholdId, type Instant, type UserId, toInstant } from '../../shared/ids'
import { hashToken } from '../auth/token'
import type { Db } from '../db/client'
import { invitation, membership } from '../db/schema'

export type AcceptResult =
	| { kind: 'joined'; householdId: HouseholdId }
	| { kind: 'alreadyInHousehold'; householdId: HouseholdId }
	| { kind: 'unavailable'; reason: 'not_found' | 'expired' | 'used' | 'revoked' }
	| { kind: 'alreadyMember' }

export async function acceptInvitation(
	db: Db,
	userId: UserId,
	token: string,
	now: Date,
): Promise<AcceptResult> {
	const tokenHash = await hashToken(token)
	const at = toInstant(now)
	let failure: unknown
	try {
		const [, joined] = await db.batch([
			db
				.update(invitation)
				.set({ state: 'accepted', acceptedBy: userId, acceptedAt: at })
				.where(
					and(eq(invitation.tokenHash, tokenHash), eq(invitation.state, 'pending'), gt(invitation.expiresAt, at)),
				),
			db
				.insert(membership)
				.select((qb) =>
					qb
						.select({
							householdId: invitation.householdId,
							userId: sql<UserId>`${userId}`.as('user_id'),
							role: sql<'member'>`'member'`.as('role'),
							joinedAt: sql<Instant>`${at}`.as('joined_at'),
						})
						.from(invitation)
						.where(
							and(
								eq(invitation.tokenHash, tokenHash),
								eq(invitation.state, 'accepted'),
								eq(invitation.acceptedBy, userId),
								eq(invitation.acceptedAt, at),
							),
						),
				)
				.returning({ householdId: membership.householdId }),
		])
		const row = joined[0]
		if (row) return { kind: 'joined', householdId: row.householdId }
	} catch (error) {
		failure = error
	}
	const explained = await classify(db, userId, tokenHash, at)
	if (explained) return explained
	throw failure ?? new Error('invitation accept changed nothing and left no explanation')
}

async function classify(db: Db, userId: UserId, tokenHash: string, at: Instant): Promise<AcceptResult | null> {
	const [found, member] = await Promise.all([
		db
			.select({ householdId: invitation.householdId, state: invitation.state, expiresAt: invitation.expiresAt })
			.from(invitation)
			.where(eq(invitation.tokenHash, tokenHash))
			.get(),
		db.select({ householdId: membership.householdId }).from(membership).where(eq(membership.userId, userId)).get(),
	])
	if (found && member?.householdId === found.householdId) {
		return { kind: 'alreadyInHousehold', householdId: found.householdId }
	}
	if (member) return { kind: 'alreadyMember' }
	if (!found) return { kind: 'unavailable', reason: 'not_found' }
	if (found.state === 'revoked') return { kind: 'unavailable', reason: 'revoked' }
	if (found.state === 'accepted') return { kind: 'unavailable', reason: 'used' }
	if (found.expiresAt <= at) return { kind: 'unavailable', reason: 'expired' }
	return null
}
