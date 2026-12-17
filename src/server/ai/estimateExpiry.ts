import type { ExpiryEstimateResponse } from '../../shared/api'
import type { ItemId } from '../../shared/ids'
import { expiryAnswerSchema, parseJsonObject } from '../../shared/proposal'
import { MAX_SHELF_LIFE_DAYS, getItemForEstimate, storeEstimatedShelfLife } from '../db/repo/shelfLife'
import { addDays, daysLeft, todayInTokyo } from '../../shared/stock'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { recordAiUsage } from '../db/repo/proposals'
import { type AiClient, costMicroYen } from './model'
import { expiryPrompt } from './prompt'

const BLANK: ExpiryEstimateResponse = { expiresOn: null, source: 'none' }

// 補充の期限の初期値。品目が覚えている日持ちがあればそれを、なければ AI に1回だけ聞いて品目に覚えさせる。
export async function estimateExpiry(
	db: Db,
	scope: HouseholdScope,
	ai: AiClient,
	itemId: ItemId,
	now: Date,
): Promise<ExpiryEstimateResponse | null> {
	const found = await getItemForEstimate(db, scope, itemId)
	if (!found) return null
	const today = todayInTokyo(now)
	switch (found.shelfLife.kind) {
		case 'days':
			return { expiresOn: addDays(today, found.shelfLife.days), source: 'learned' }
		case 'none':
			return { expiresOn: null, source: 'learned' }
		case 'unknown':
			break
	}

	let reply: Awaited<ReturnType<AiClient>>
	try {
		reply = await ai(expiryPrompt(found.name, found.categoryName, today))
	} catch (error) {
		console.warn('ai call failed', error instanceof Error ? error.message : error)
		return BLANK
	}
	await recordAiUsage(
		db,
		scope.householdId,
		{
			kind: 'expiry',
			model: reply.model,
			inputTokens: reply.inputTokens,
			outputTokens: reply.outputTokens,
			costMicroYen: costMicroYen(reply.inputTokens, reply.outputTokens),
		},
		now,
	)
	const outcome = parseJsonObject(reply.text, expiryAnswerSchema)
	if (outcome.kind === 'unparseable') return BLANK
	const { expiresOn } = outcome.value
	if (expiresOn === null) {
		await storeEstimatedShelfLife(db, scope, itemId, { kind: 'none' })
		return { expiresOn: null, source: 'ai' }
	}
	const days = daysLeft(expiresOn, today)
	if (days < 0 || days > MAX_SHELF_LIFE_DAYS) return BLANK
	await storeEstimatedShelfLife(db, scope, itemId, { kind: 'days', days })
	return { expiresOn, source: 'ai' }
}
