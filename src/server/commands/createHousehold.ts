import { eq } from 'drizzle-orm'
import {
	type HouseholdId,
	type UserId,
	newCategoryId,
	newHouseholdId,
	toInstant,
} from '../../shared/ids'
import type { Db } from '../db/client'
import { category, household, membership } from '../db/schema'

export const DEFAULT_CATEGORIES = ['生鮮食品', '調味料', 'その他食材', '日用品'] as const

export type CreateHouseholdResult =
	| { kind: 'created'; householdId: HouseholdId }
	| { kind: 'alreadyMember' }

export async function createHousehold(
	db: Db,
	userId: UserId,
	name: string,
	now: Date,
): Promise<CreateHouseholdResult> {
	const householdId = newHouseholdId()
	const at = toInstant(now)
	try {
		await db.batch([
			db.insert(household).values({ id: householdId, name, createdAt: at }),
			db.insert(membership).values({ householdId, userId, role: 'owner', joinedAt: at }),
			db.insert(category).values(
				DEFAULT_CATEGORIES.map((categoryName, sortOrder) => ({
					id: newCategoryId(),
					householdId,
					name: categoryName,
					sortOrder,
				})),
			),
		])
	} catch (error) {
		const existing = await db
			.select({ householdId: membership.householdId })
			.from(membership)
			.where(eq(membership.userId, userId))
			.get()
		if (existing) return { kind: 'alreadyMember' }
		throw error
	}
	return { kind: 'created', householdId }
}
