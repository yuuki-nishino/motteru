import { useState } from 'react'
import { MAX_STOCK_QUANTITY, type ShoppingEntryDto } from '../../shared/api'
import { checkShopping } from '../api'
import { FAILED_MESSAGE, shoppingErrorMessage } from '../format'

type Props = {
	entry: ShoppingEntryDto
	storeName: string
	onDone: (notice: string | null) => void
	onCancel: () => void
}

export function ShoppingCheck({ entry, storeName, onDone, onCancel }: Props) {
	const [quantity, setQuantity] = useState(entry.quantity)
	const [expiresOn, setExpiresOn] = useState('')
	const [requestId] = useState(() => crypto.randomUUID())
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function submit() {
		setBusy(true)
		setError(null)
		try {
			const outcome = await checkShopping(entry.id, { requestId, quantity, expiresOn: expiresOn || null })
			if (outcome.kind === 'ok') onDone(null)
			else onDone(shoppingErrorMessage(outcome.error))
		} catch {
			setError(FAILED_MESSAGE)
			setBusy(false)
		}
	}

	return (
		<div className="overlay">
			<div className="sheet" role="dialog" aria-modal="true" aria-label={`${entry.name}を補充`}>
				<span className="grab" />
				<div className="sheet-head">
					<h2>{entry.name} を補充</h2>
					<span className="sub">{storeName}・買い物リストから</span>
				</div>
				{error && (
					<p className="error" role="alert">
						{error}
					</p>
				)}
				<div className="field">
					<span className="lbl">買った数</span>
					<div className="stepper">
						<button
							className="sbtn"
							type="button"
							aria-label="減らす"
							disabled={busy || quantity <= 1}
							onClick={() => setQuantity((current) => current - 1)}
						>
							−
						</button>
						<span className="val" aria-live="polite">
							{quantity}
							{entry.unit}
						</span>
						<button
							className="sbtn"
							type="button"
							aria-label="増やす"
							disabled={busy || quantity >= MAX_STOCK_QUANTITY}
							onClick={() => setQuantity((current) => current + 1)}
						>
							＋
						</button>
					</div>
				</div>
				<div className="field">
					<label htmlFor="check-expires">期限（空なら期限なし）</label>
					<input id="check-expires" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
					<span className="sub">パッケージの日付を入れてください。あとで在庫から直すこともできます</span>
				</div>
				<div className="actions">
					<button className="btn grow" type="button" disabled={busy} onClick={onCancel}>
						やめる
					</button>
					<button className="btn pri grow" type="button" disabled={busy} onClick={submit}>
						補充する
					</button>
				</div>
			</div>
		</div>
	)
}
