import { eq } from 'drizzle-orm'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { household } from '../db/schema'

export async function renameHousehold(db: Db, scope: HouseholdScope, name: string): Promise<void> {
	await db.update(household).set({ name }).where(eq(household.id, scope.householdId))
}
