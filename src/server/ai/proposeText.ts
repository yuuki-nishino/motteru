import type { ProposalResponse } from '../../shared/proposalApi'
import { type IdFactory, realIds } from '../../shared/ids'
import { parseProposal } from '../../shared/proposal'
import type { HouseholdScope } from '../auth/scope'
import type { Db } from '../db/client'
import type { AiClient } from './model'
import { textPrompt } from './prompt'
import { propose } from './propose'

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
	const proposed = await propose(
		db,
		scope,
		ai,
		{
			kind: 'text',
			prompt: (master, today) => textPrompt(master, today, text),
			parse: parseProposal,
			refs: (proposal) => proposal.operations.map((operation) => operation.item),
		},
		now,
		ids,
	)
	return proposed.kind === 'ok' ? { kind: 'ok', response: { operations: proposed.value.operations, items: proposed.items } } : proposed
}
