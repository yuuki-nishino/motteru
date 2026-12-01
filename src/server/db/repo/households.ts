import { and, asc, desc, eq, gt, sql } from 'drizzle-orm'
import type { HouseholdDto, HouseholdResponse } from '../../../shared/api'
import { type HouseholdId, toInstant } from '../../../shared/ids'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { category, household, invitation, membership, user } from '../schema'

export async function getHousehold(
	db: Db,
	scope: HouseholdScope,
	now: Date,
): Promise<HouseholdResponse | null> {
	const [row, categories, members, invitations] = await Promise.all([
		db
			.select({ id: household.id, name: household.name, timeZone: household.timeZone })
			.from(household)
			.where(eq(household.id, scope.householdId))
			.get(),
		db
			.select({ id: category.id, name: category.name, sortOrder: category.sortOrder })
			.from(category)
			.where(eq(category.householdId, scope.householdId))
			.orderBy(asc(category.sortOrder)),
		db
			.select({ userId: user.id, displayName: user.displayName, role: membership.role })
			.from(membership)
			.innerJoin(user, eq(user.id, membership.userId))
			.where(eq(membership.householdId, scope.householdId))
			.orderBy(sql`${membership.role} = 'owner' DESC`, asc(membership.joinedAt)),
		db
			.select({ id: invitation.id, expiresAt: invitation.expiresAt })
			.from(invitation)
			.where(
				and(
					eq(invitation.householdId, scope.householdId),
					eq(invitation.state, 'pending'),
					gt(invitation.expiresAt, toInstant(now)),
				),
			)
			.orderBy(desc(invitation.createdAt)),
	])
	return row ? { household: row, categories, members, invitations } : null
}

export const findHouseholdDto = (db: Db, householdId: HouseholdId): Promise<HouseholdDto | undefined> =>
	db
		.select({ id: household.id, name: household.name, timeZone: household.timeZone })
		.from(household)
		.where(eq(household.id, householdId))
		.get()
