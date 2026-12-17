import { useEffect, useRef, useState } from 'react'
import { MAX_PROPOSAL_TEXT, type ProposalResponse } from '../../shared/proposalApi'
import { createTextProposal } from '../api'

type Props = {
	initialText: string
	onProposal: (text: string, proposal: ProposalResponse) => void
	onClose: () => void
}

type Status = { kind: 'idle' } | { kind: 'waiting' } | { kind: 'failed'; reason: 'unparseable' | 'unavailable' }

const FAILURE_MESSAGE = {
	unparseable: '案を作れませんでした。書き方を変えて、もう一度お試しください。',
	unavailable: 'AI につながりませんでした。時間をおいて、もう一度お試しください。',
} as const

const EXAMPLES = ['例：「シャンプー詰め替え2個買った」', '例：「豆腐使い切った、鶏むね1パック使った」']

export function InputSheet({ initialText, onProposal, onClose }: Props) {
	const [text, setText] = useState(initialText)
	const [status, setStatus] = useState<Status>({ kind: 'idle' })
	const abort = useRef<AbortController | null>(null)
	const waiting = status.kind === 'waiting'
	const ready = text.trim() !== ''

	useEffect(() => () => abort.current?.abort(), [])

	async function submit() {
		if (waiting || !ready) return
		const controller = new AbortController()
		abort.current = controller
		setStatus({ kind: 'waiting' })
		try {
			const outcome = await createTextProposal(text.trim(), controller.signal)
			if (controller.signal.aborted) return
			if (outcome.kind === 'ok') onProposal(text, outcome.proposal)
			else setStatus({ kind: 'failed', reason: 'unparseable' })
		} catch {
			if (!controller.signal.aborted) setStatus({ kind: 'failed', reason: 'unavailable' })
		}
	}

	return (
		<div className="overlay">
			<form
				className="sheet"
				role="dialog"
				aria-modal="true"
				aria-label="なにがあった？"
				onSubmit={(e) => {
					e.preventDefault()
					void submit()
				}}
			>
				<span className="grab" />
				<div className="sheet-top">
					<h2>なにがあった？</h2>
					<button className="x" type="button" aria-label="閉じる" onClick={onClose}>
						<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1E1E1C" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
							<path d="M6 6l12 12M18 6L6 18" />
						</svg>
					</button>
				</div>
				<label className="ta">
					<span className="sub">買ったもの・使い切ったもの・買い物リストに入れたいものを、まとめて書けます</span>
					<textarea
						aria-label="入力"
						placeholder="例：牛乳2本と卵を買った。醤油を使い切った"
						value={text}
						maxLength={MAX_PROPOSAL_TEXT}
						readOnly={waiting}
						autoFocus
						onChange={(e) => setText(e.target.value)}
					/>
				</label>
				{status.kind === 'failed' && (
					<p className="error" role="alert">
						{FAILURE_MESSAGE[status.reason]}
					</p>
				)}
				{waiting && (
					<p className="info progress" role="status">
						<span className="spin" aria-hidden="true" />
						AI が案を作っています。数秒かかります。
					</p>
				)}
				<div className="examples">
					{EXAMPLES.map((example) => (
						<span key={example}>{example}</span>
					))}
				</div>
				<div className="actions">
					<button className="btn pri grow" type="submit" disabled={waiting || !ready} aria-busy={waiting}>
						{waiting ? '案を作っています…' : '案を作る'}
					</button>
				</div>
			</form>
		</div>
	)
}
