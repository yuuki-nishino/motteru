import { useEffect, useRef, useState } from 'react'
import { MAX_PROPOSAL_TEXT, type ProposalResponse } from '../../shared/proposalApi'
import { todayInTokyo } from '../../shared/stock'
import { createReceiptProposal, createTextProposal } from '../api'
import { type DraftOrigin, receiptOrigin } from '../proposalDraft'
import { ReceiptImageError, shrinkReceipt } from '../receipt/shrink'
import { MIC_ERROR_MESSAGE, appendSpoken } from '../voice/mic'
import { useVoiceInput } from '../voice/useVoiceInput'

type Props = {
	initialText: string
	onProposal: (text: string, proposal: ProposalResponse, origin: DraftOrigin) => void
	onClose: () => void
}

type FailureReason = 'unparseable' | 'unavailable' | 'receiptUnparseable' | 'imageUnreadable'

type Status = { kind: 'idle' } | { kind: 'waiting'; on: 'text' | 'receipt' } | { kind: 'failed'; reason: FailureReason }

const FAILURE_MESSAGE: Record<FailureReason, string> = {
	unparseable: '読み取れませんでした。書き方を変えて、もう一度お試しください。',
	receiptUnparseable: 'レシートを読み取れませんでした。明るい場所で、レシート全体が入るように撮り直してください。',
	imageUnreadable: '画像を読み込めませんでした。別の写真でお試しください。',
	unavailable: 'AI につながりませんでした。時間をおいて、もう一度お試しください。',
}

const EXAMPLES = ['例：「シャンプー詰め替え2個買った」', '例：「豆腐使い切った、鶏むね1パック使った」']

export function InputSheet({ initialText, onProposal, onClose }: Props) {
	const [text, setText] = useState(initialText)
	const [status, setStatus] = useState<Status>({ kind: 'idle' })
	const abort = useRef<AbortController | null>(null)
	const cameraInput = useRef<HTMLInputElement>(null)
	const albumInput = useRef<HTMLInputElement>(null)
	const [picking, setPicking] = useState(false)
	const [cutNote, setCutNote] = useState(false)
	const latestText = useRef(text)
	latestText.current = text
	const waiting = status.kind === 'waiting'
	const ready = text.trim() !== ''

	// 話した文字は、認識が終わったときに、いまの文章の最後に足す。自動では送らない。
	const mic = useVoiceInput((spoken) => {
		const next = appendSpoken(latestText.current, spoken, MAX_PROPOSAL_TEXT)
		latestText.current = next.text
		setText(next.text)
		setCutNote(next.truncated)
	})
	const listening = mic.state.kind === 'listening' || mic.state.kind === 'starting'

	useEffect(() => () => abort.current?.abort(), [])

	async function submit() {
		if (waiting || listening || !ready) return
		const controller = new AbortController()
		abort.current = controller
		setStatus({ kind: 'waiting', on: 'text' })
		try {
			const outcome = await createTextProposal(text.trim(), controller.signal)
			if (controller.signal.aborted) return
			if (outcome.kind === 'ok') onProposal(text, outcome.proposal, { kind: 'text' })
			else setStatus({ kind: 'failed', reason: 'unparseable' })
		} catch {
			if (!controller.signal.aborted) setStatus({ kind: 'failed', reason: 'unavailable' })
		}
	}

	// Shrinking and the AI call share one waiting state, so the sheet looks the same for both.
	async function submitReceipt(file: File) {
		if (waiting || listening) return
		const controller = new AbortController()
		abort.current = controller
		setStatus({ kind: 'waiting', on: 'receipt' })
		try {
			const image = await shrinkReceipt(file)
			if (controller.signal.aborted) return
			const outcome = await createReceiptProposal(image, controller.signal)
			if (controller.signal.aborted) return
			if (outcome.kind === 'ok') {
				onProposal(text, outcome.proposal, receiptOrigin(outcome.proposal.purchasedOn, todayInTokyo(new Date())))
			} else {
				const reason = { unparseable: 'receiptUnparseable', too_large: 'imageUnreadable', unavailable: 'unavailable' } as const
				setStatus({ kind: 'failed', reason: reason[outcome.kind] })
			}
		} catch (error) {
			if (controller.signal.aborted) return
			setStatus({ kind: 'failed', reason: error instanceof ReceiptImageError ? 'imageUnreadable' : 'unavailable' })
		}
	}

	return (
		<div className="overlay">
			<form
				className="sheet"
				role="dialog"
				aria-modal="true"
				aria-label="AIで更新"
				onSubmit={(e) => {
					e.preventDefault()
					void submit()
				}}
			>
				<span className="grab" />
				<div className="sheet-top">
					<h2>AIで更新</h2>
					<div className="sheet-tools">
						{/* 見出しの横に置くと、キーボードが出ていても隠れない。 */}
						<button
							className="receipt-open"
							type="button"
							aria-expanded={picking}
							disabled={waiting || listening}
							onClick={() => setPicking(!picking)}
						>
							<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
								<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
								<path d="M9 8h6M9 12h6" />
							</svg>
							レシートで登録
						</button>
						<button className="x" type="button" aria-label="閉じる" onClick={onClose}>
							<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1E1E1C" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
								<path d="M6 6l12 12M18 6L6 18" />
							</svg>
						</button>
					</div>
				</div>
				{/* 待っている間と聞いている間は、開いていたメニューも閉じる。選んだ写真が何も言わずに捨てられないように。 */}
				{picking && !waiting && !listening && (
					<div className="receipt-pick" role="group" aria-label="レシートの写真">
						<button
							className="btn"
							type="button"
							onClick={() => {
								setPicking(false)
								cameraInput.current?.click()
							}}
						>
							<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1E1E1C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
								<path d="M4 8h3l2-3h6l2 3h3v11H4z" />
								<circle cx="12" cy="13" r="3.5" />
							</svg>
							写真を撮る
						</button>
						<button
							className="btn"
							type="button"
							onClick={() => {
								setPicking(false)
								albumInput.current?.click()
							}}
						>
							<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1E1E1C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
								<rect x="4" y="5" width="16" height="14" rx="2" />
								<circle cx="9" cy="10" r="1.5" />
								<path d="M20 16l-5-5-9 8" />
							</svg>
							アルバムから選ぶ
						</button>
					</div>
				)}
				<div className="ta">
					<span className="sub">買ったもの・使い切ったもの・買い物リストに入れたいものを、話すか書いて伝えてください</span>
					<div className="tawrap">
							<textarea
							aria-label="入力"
							placeholder="例：牛乳2本と卵を買った。醤油を使い切った"
							value={text}
							maxLength={MAX_PROPOSAL_TEXT}
							readOnly={waiting}
							autoFocus
							onChange={(e) => setText(e.target.value)}
						/>
						{mic.supported && (
							<button
								className={listening ? 'inmic on' : 'inmic'}
								type="button"
								aria-label={listening ? '音声入力を止める' : '音声で入力'}
								disabled={waiting}
								onClick={() => {
									setCutNote(false)
									mic.toggle()
								}}
							>
								{listening ? (
									<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
										<rect x="6" y="6" width="12" height="12" rx="2" />
									</svg>
								) : (
									<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
										<rect x="9" y="3" width="6" height="11" rx="3" />
										<path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
									</svg>
								)}
								{listening ? '止める' : '話す'}
							</button>
						)}
					</div>
				</div>
				{mic.state.kind === 'starting' && (
					<p className="info progress" role="status">
						<span className="spin" aria-hidden="true" />
						マイクを準備しています…
					</p>
				)}
				{mic.state.kind === 'listening' && (
					<div className="listening">
						<p className="info progress" role="status">
							<span className="pulse" aria-hidden="true" />
							聞いています。話し終えたら、「止める」を押してください。
						</p>
						{mic.state.interim !== '' && <p className="interim">{mic.state.interim}</p>}
					</div>
				)}
				{mic.state.kind === 'error' && (
					<p className="error" role="alert">
						{MIC_ERROR_MESSAGE[mic.state.error]}
					</p>
				)}
				{cutNote && (
					<p className="info" role="status">
						{MAX_PROPOSAL_TEXT}文字までなので、話した文字は途中で切りました。
					</p>
				)}
				{status.kind === 'failed' && (
					<p className="error" role="alert">
						{FAILURE_MESSAGE[status.reason]}
					</p>
				)}
				{status.kind === 'waiting' && (
					<p className="info progress" role="status">
						<span className="spin" aria-hidden="true" />
						{status.on === 'receipt' ? 'AI がレシートを読んでいます。長いレシートは30秒ほどかかります。' : 'AI が考えています。数秒かかります。'}
					</p>
				)}
				<div className="examples">
					{EXAMPLES.map((example) => (
						<span key={example}>{example}</span>
					))}
				</div>
				{(['camera', 'album'] as const).map((source) => (
					<input
						key={source}
						ref={source === 'camera' ? cameraInput : albumInput}
						type="file"
						accept="image/*"
						// capture があるとカメラだけが開く。ないと iPhone はアルバムとカメラを選ぶメニューを出す。
						capture={source === 'camera' ? 'environment' : undefined}
						hidden
						aria-label={source === 'camera' ? 'カメラで撮るレシート' : 'アルバムのレシート'}
						onChange={(e) => {
							const file = e.target.files?.[0]
							e.target.value = ''
							if (file) void submitReceipt(file)
						}}
					/>
				))}
				<div className="actions">
					<button className="btn pri grow" type="submit" disabled={waiting || listening || !ready} aria-busy={waiting}>
						{waiting ? 'AIが考えています…' : 'AIに伝える'}
					</button>
				</div>
			</form>
		</div>
	)
}
