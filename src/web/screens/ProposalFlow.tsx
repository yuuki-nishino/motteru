import { useState } from 'react'
import type { ProposalResponse } from '../../shared/proposalApi'
import { Confirm } from './Confirm'
import { InputSheet } from './InputSheet'

type Step = { kind: 'input'; text: string } | { kind: 'confirm'; text: string; proposal: ProposalResponse }

type Props = { onClose: () => void; onApplied: () => void }

export function ProposalFlow({ onClose, onApplied }: Props) {
	const [step, setStep] = useState<Step>({ kind: 'input', text: '' })

	if (step.kind === 'input') {
		return (
			<InputSheet
				initialText={step.text}
				onClose={onClose}
				onProposal={(text, proposal) => setStep({ kind: 'confirm', text, proposal })}
			/>
		)
	}
	return (
		<Confirm
			proposal={step.proposal}
			text={step.text}
			onBack={() => setStep({ kind: 'input', text: step.text })}
			onCancel={onClose}
			onApplied={onApplied}
		/>
	)
}
