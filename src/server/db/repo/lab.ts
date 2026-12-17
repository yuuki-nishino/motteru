import type { Instant } from '../../../shared/ids'
import type { VoiceResult } from '../../../shared/labApi'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { labVoiceResult } from '../schema'

// 端末が決めた id が同じ行は、もう入っているので飛ばす（送り直しても二重に入らない）。
export async function insertVoiceResults(db: Db, scope: HouseholdScope, results: readonly VoiceResult[], userAgent: string, now: Instant): Promise<number> {
	const inserted = await db
		.insert(labVoiceResult)
		.values(results.map((r) => ({ ...r, householdId: scope.householdId, userAgent, createdAt: now })))
		.onConflictDoNothing()
		.returning({ id: labVoiceResult.id })
	return inserted.length
}
