import type { ProposalResponse } from '../../shared/proposalApi'
import { type IdFactory, type ItemId, realIds } from '../../shared/ids'
import { parseProposal } from '../../shared/proposal'
import { todayInTokyo } from '../../shared/stock'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { loadMaster, loadProposalItems, recordAiUsage } from '../db/repo/proposals'
import { type AiClient, costMicroYen } from './model'
import { textPrompt } from './prompt'

export type ProposeResult =
	| { kind: 'ok'; response: ProposalResponse }
	| { kind: 'unparseable' }
	| { kind: 'unavailable' }

export async function proposeText(
	db: Db,
	scope: HouseholdScope,
	ai: AiClient,
	text: string,
	now: Date,
	ids: IdFactory = realIds,
): Promise<ProposeResult> {
	const master = await loadMaster(db, scope)
	let reply: Awaited<ReturnType<AiClient>>
	try {
		reply = await ai(textPrompt(master, todayInTokyo(now), text))
	} catch (error) {
		console.warn('ai call failed', error instanceof Error ? error.message : error)
		return { kind: 'unavailable' }
	}
	await recordAiUsage(
		db,
		scope.householdId,
		{
			kind: 'text',
			model: reply.model,
			inputTokens: reply.inputTokens,
			outputTokens: reply.outputTokens,
			costMicroYen: costMicroYen(reply.inputTokens, reply.outputTokens),
		},
		now,
		ids.aiUsage(),
	)
	const outcome = parseProposal(reply.text)
	if (outcome.kind === 'unparseable') return { kind: 'unparseable' }

	const known = new Set<string>(master.map((row) => row.id))
	const referenced = new Set<ItemId>()
	for (const operation of outcome.value.operations) {
		if (operation.item.kind !== 'existing') continue
		if (!known.has(operation.item.itemId)) return { kind: 'unparseable' }
		referenced.add(operation.item.itemId as ItemId)
	}
	const items = await loadProposalItems(db, scope, [...referenced])
	return { kind: 'ok', response: { operations: outcome.value.operations, items } }
}
