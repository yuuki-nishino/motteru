import { and, eq, gt, sql } from 'drizzle-orm'
import type { HouseholdDto } from '../../shared/api'
import { type Instant, type UserId, toInstant } from '../../shared/ids'
import { hashToken } from '../auth/token'
import type { Db } from '../db/client'
import { household, invitation, membership } from '../db/schema'

export type AcceptResult =
	| { kind: 'joined'; household: HouseholdDto }
	| { kind: 'alreadyInHousehold'; household: HouseholdDto }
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
		const [, joined, joinedHousehold] = await db.batch([
			db
				.update(invitation)
				.set({ state: 'accepted', acceptedBy: userId, acceptedAt: at })
				.where(
					and(eq(invitation.tokenHash, tokenHash), eq(invitation.state, 'pending'), gt(invitation.expiresAt, at)),
				),
			db
				.insert(membership)
				.select(
					db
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
			db
				.select({ id: household.id, name: household.name, timeZone: household.timeZone })
				.from(household)
				.innerJoin(invitation, eq(invitation.householdId, household.id))
				.where(
					and(
						eq(invitation.tokenHash, tokenHash),
						eq(invitation.state, 'accepted'),
						eq(invitation.acceptedBy, userId),
						eq(invitation.acceptedAt, at),
					),
				),
		])
		const joinedRow = joinedHousehold[0]
		if (joined[0] && joinedRow) return { kind: 'joined', household: joinedRow }
	} catch (error) {
		failure = error
	}
	const explained = await classify(db, userId, tokenHash, at)
	if (explained) return explained
	throw failure ?? new Error('invitation accept changed nothing and left no explanation')
}

async function classify(db: Db, userId: UserId, tokenHash: string, at: Instant): Promise<AcceptResult | null> {
	const [[found], [member]] = await db.batch([
		db
			.select({ householdId: invitation.householdId, state: invitation.state, expiresAt: invitation.expiresAt })
			.from(invitation)
			.where(eq(invitation.tokenHash, tokenHash)),
		db
			.select({ id: household.id, name: household.name, timeZone: household.timeZone })
			.from(membership)
			.innerJoin(household, eq(household.id, membership.householdId))
			.where(eq(membership.userId, userId)),
	])
	if (found && member?.id === found.householdId) return { kind: 'alreadyInHousehold', household: member }
	if (member) return { kind: 'alreadyMember' }
	if (!found) return { kind: 'unavailable', reason: 'not_found' }
	if (found.state === 'revoked') return { kind: 'unavailable', reason: 'revoked' }
	if (found.state === 'accepted') return { kind: 'unavailable', reason: 'used' }
	if (found.expiresAt <= at) return { kind: 'unavailable', reason: 'expired' }
	return null
}
