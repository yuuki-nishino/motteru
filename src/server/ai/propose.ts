import type { ProposalItemDto } from '../../shared/proposalApi'
import { type IdFactory, type ItemId, type LocalDate, realIds } from '../../shared/ids'
import type { ItemRef, Outcome } from '../../shared/proposal'
import { todayInTokyo } from '../../shared/stock'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { type AiUsageRow, loadMaster, loadProposalItems, type MasterRow, recordAiUsage } from '../db/repo/proposals'
import { type AiCall, type AiClient, costMicroYen } from './model'

export type ProposeSpec<T> = {
	kind: AiUsageRow['kind']
	prompt: (master: readonly MasterRow[], today: LocalDate) => AiCall
	parse: (raw: string) => Outcome<T>
	refs: (value: T) => readonly ItemRef[]
}

export type Proposed<T> = { kind: 'ok'; value: T; items: ProposalItemDto[] } | { kind: 'unparseable' } | { kind: 'unavailable' }

// 文章とレシートで共通の流れ。マスタを読む、AI を呼ぶ、使った分を記録する、応答を読む、マスタにない既存 ID を断る、案が指す品目を読む。
export async function propose<T>(
	db: Db,
	scope: HouseholdScope,
	ai: AiClient,
	spec: ProposeSpec<T>,
	now: Date,
	ids: IdFactory = realIds,
): Promise<Proposed<T>> {
	const master = await loadMaster(db, scope)
	let reply: Awaited<ReturnType<AiClient>>
	try {
		reply = await ai(spec.prompt(master, todayInTokyo(now)))
	} catch (error) {
		console.warn('ai call failed', error instanceof Error ? error.message : error)
		return { kind: 'unavailable' }
	}
	await recordAiUsage(
		db,
		scope.householdId,
		{
			kind: spec.kind,
			model: reply.model,
			inputTokens: reply.inputTokens,
			outputTokens: reply.outputTokens,
			costMicroYen: costMicroYen(reply.inputTokens, reply.outputTokens),
		},
		now,
		ids.aiUsage(),
	)
	const outcome = spec.parse(reply.text)
	if (outcome.kind === 'unparseable') return { kind: 'unparseable' }

	const known = new Set<string>(master.map((row) => row.id))
	const referenced = new Set<ItemId>()
	for (const ref of spec.refs(outcome.value)) {
		if (ref.kind !== 'existing') continue
		if (!known.has(ref.itemId)) return { kind: 'unparseable' }
		referenced.add(ref.itemId as ItemId)
	}
	return { kind: 'ok', value: outcome.value, items: await loadProposalItems(db, scope, [...referenced], now) }
}
