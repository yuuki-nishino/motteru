import type { ReceiptProposalResponse } from '../../shared/proposalApi'
import { type IdFactory, realIds } from '../../shared/ids'
import { parseReceiptProposal } from '../../shared/proposal'
import { addDays, daysLeft, todayInTokyo } from '../../shared/stock'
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
	const today = todayInTokyo(now)
	// 今日より後の印字は読み違いとみなして捨てる。AI は期限をその日付から数えたので、同じ日数だけ前にずらして今日から数え直す。
	const ahead = purchasedOn !== null && purchasedOn > today ? daysLeft(purchasedOn, today) : 0
	return {
		kind: 'ok',
		response: {
			operations: lines.map((line) => ({
				kind: 'restock',
				item: line.item,
				quantity: line.quantity,
				expiresOn: line.expiresOn && addDays(line.expiresOn, -ahead),
			})),
			items: proposed.items,
			purchasedOn: ahead > 0 ? null : purchasedOn,
		},
	}
}
