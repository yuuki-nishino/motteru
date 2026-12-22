import { useState } from 'react'
import type { ProposalResponse } from '../../shared/proposalApi'
import type { DraftOrigin } from '../proposalDraft'
import { Confirm } from './Confirm'
import { InputSheet } from './InputSheet'

type Step = { kind: 'input'; text: string } | { kind: 'confirm'; text: string; proposal: ProposalResponse; origin: DraftOrigin }

type Props = { onClose: () => void; onApplied: () => void }

export function ProposalFlow({ onClose, onApplied }: Props) {
	const [step, setStep] = useState<Step>({ kind: 'input', text: '' })

	if (step.kind === 'input') {
		return (
			<InputSheet
				initialText={step.text}
				onClose={onClose}
				onProposal={(text, proposal, origin) => setStep({ kind: 'confirm', text, proposal, origin })}
			/>
		)
	}
	return (
		<Confirm
			proposal={step.proposal}
			origin={step.origin}
			text={step.text}
			onBack={() => setStep({ kind: 'input', text: step.text })}
			onCancel={onClose}
			onApplied={onApplied}
		/>
	)
}
