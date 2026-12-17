import { useState } from 'react'
import type { ShoppingEntryDto, StoreDto } from '../../shared/api'
import type { StoreId } from '../../shared/ids'
import { NO_STORE_LABEL } from '../../shared/shopping'
import { FAILED_MESSAGE } from '../format'

export function StoreNameForm({ onAdd, onCancel }: { onAdd: (name: string) => Promise<void>; onCancel: () => void }) {
	const [name, setName] = useState('')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function submit() {
		setBusy(true)
		setError(null)
		try {
			await onAdd(name.trim())
		} catch {
			setError(FAILED_MESSAGE)
			setBusy(false)
		}
	}

	return (
		<form
			className="form"
			onSubmit={(e) => {
				e.preventDefault()
				void submit()
			}}
		>
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
			<div className="field">
				<label htmlFor="store-name">店の名前</label>
				<input id="store-name" value={name} maxLength={30} autoComplete="off" onChange={(e) => setName(e.target.value)} />
			</div>
			<div className="actions">
				<button className="btn grow" type="button" disabled={busy} onClick={onCancel}>
					やめる
				</button>
				<button className="btn pri grow" type="submit" disabled={busy || name.trim() === ''}>
					追加する
				</button>
			</div>
		</form>
	)
}

type Props = {
	entry: ShoppingEntryDto
	stores: readonly StoreDto[]
	onPick: (storeId: StoreId | null) => void
	onAddStore: (name: string) => Promise<StoreDto>
	onClose: () => void
}

export function StoreSheet({ entry, stores, onPick, onAddStore, onClose }: Props) {
	const [adding, setAdding] = useState(false)
	const choice = (storeId: StoreId | null, name: string) => (
		<li key={storeId ?? NO_STORE_LABEL}>
			<button
				className={`choice${entry.storeId === storeId ? ' on' : ''}`}
				type="button"
				aria-current={entry.storeId === storeId ? 'true' : undefined}
				onClick={() => (entry.storeId === storeId ? onClose() : onPick(storeId))}
			>
				<span>{name}</span>
				{entry.storeId === storeId && <span aria-hidden="true">✓</span>}
			</button>
		</li>
	)

	return (
		<div className="overlay">
			<div className="sheet" role="dialog" aria-modal="true" aria-label={`${entry.name}の店`}>
				<span className="grab" />
				<div className="sheet-head">
					<h2>{entry.name}の店</h2>
					<span className="sub">選んだ店が、この品目の普段の店になります</span>
				</div>
				{adding ? (
					<StoreNameForm
						onCancel={() => setAdding(false)}
						onAdd={async (name) => {
							const created = await onAddStore(name)
							onPick(created.id)
						}}
					/>
				) : (
					<>
						<ul className="choices">
							{stores.map((store) => choice(store.id, store.name))}
							{choice(null, NO_STORE_LABEL)}
						</ul>
						<button className="btn" type="button" onClick={() => setAdding(true)}>
							＋ 店を追加
						</button>
						<button className="btn" type="button" onClick={onClose}>
							閉じる
						</button>
					</>
				)}
			</div>
		</div>
	)
}
