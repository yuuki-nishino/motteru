import { asc, eq } from 'drizzle-orm'
import type { HouseholdResponse } from '../../../shared/api'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { category, household } from '../schema'

export async function getHousehold(db: Db, scope: HouseholdScope): Promise<HouseholdResponse | null> {
	const [row, categories] = await Promise.all([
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
	])
	return row ? { household: row, categories } : null
}
