import type { HouseholdId, UserId } from '../../shared/ids'
import type { Principal } from './session'

declare const scopeBrand: unique symbol

export type HouseholdScope = {
	readonly householdId: HouseholdId
	readonly userId: UserId
	readonly [scopeBrand]: true
}

export function scopeFor(principal: Principal): HouseholdScope | null {
	if (!principal.household) return null
	return { householdId: principal.household.id, userId: principal.user.id } as HouseholdScope
}
