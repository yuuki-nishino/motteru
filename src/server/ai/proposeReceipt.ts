import type { ReceiptProposalResponse } from '../../shared/proposalApi'
import { type IdFactory, realIds } from '../../shared/ids'
import { parseReceiptProposal } from '../../shared/proposal'
import { todayInTokyo } from '../../shared/stock'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import { bytesToBase64 } from './base64'
import { receiptPrompt } from './prompt'
import { propose } from './propose'
import type { AiClient } from './model'

export type ProposeReceiptResult =
	| { kind: 'ok'; response: ReceiptProposalResponse }
	| { kind: 'unparseable' }
	| { kind: 'unavailable' }

// 画像はここで base64 にして AI に渡すだけで、どこにも書かない。
export async function proposeReceipt(
	db: Db,
	scope: HouseholdScope,
	ai: AiClient,
	jpeg: Uint8Array,
	now: Date,
	ids: IdFactory = realIds,
): Promise<ProposeReceiptResult> {
	const image = { base64: bytesToBase64(jpeg), mime: 'image/jpeg' } as const
	const proposed = await propose(
		db,
		scope,
		ai,
		{
			kind: 'receipt',
			prompt: (master, today) => ({ ...receiptPrompt(master, today), image }),
			parse: parseReceiptProposal,
			refs: (proposal) => proposal.lines.map((line) => line.item),
		},
		now,
		ids,
	)
	if (proposed.kind !== 'ok') return proposed
	const { purchasedOn, lines } = proposed.value
	return {
		kind: 'ok',
		response: {
			operations: lines.map((line) => ({ kind: 'restock', item: line.item, quantity: line.quantity, expiresOn: line.expiresOn })),
			items: proposed.items,
			purchasedOn: purchasedOn !== null && purchasedOn > todayInTokyo(now) ? null : purchasedOn,
		},
	}
}
