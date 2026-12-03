import { type FormEvent, useState } from 'react'
import { type CategoryDto, type ItemDto, type StoreDto, itemRequestSchema } from '../../shared/api'
import { archiveItem, createItem, updateItem } from '../api'

export type ItemFormResult = { kind: 'saved'; item: ItemDto } | { kind: 'archived'; id: string }

type Props = {
	item: ItemDto | null
	categories: CategoryDto[]
	stores: StoreDto[]
	siblings?: readonly { id: string; name: string }[]
	onDone: (result?: ItemFormResult) => void
}

const sameName = (a: string, b: string) => a.trim().normalize('NFKC').toLowerCase() === b.trim().normalize('NFKC').toLowerCase()

const UNITS = ['個', '本', 'パック', '袋', '箱', '枚']

export function ItemForm({ item, categories, stores, siblings = [], onDone }: Props) {
	const [name, setName] = useState(item?.name ?? '')
	const [unit, setUnit] = useState(item?.unit ?? '個')
	const [categoryId, setCategoryId] = useState<string>(item?.categoryId ?? categories[0]?.id ?? '')
	const [storeId, setStoreId] = useState<string>(item?.usualStoreId ?? '')
	const [minQuantity, setMinQuantity] = useState(item?.minQuantity?.toString() ?? '')
	const [confirmingArchive, setConfirmingArchive] = useState(false)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function attempt(action: () => Promise<ItemFormResult>, failure: string) {
		setBusy(true)
		setError(null)
		try {
			onDone(await action())
		} catch {
			setError(failure)
			setBusy(false)
		}
	}

	function submit(event: FormEvent) {
		event.preventDefault()
		const trimmedMin = minQuantity.trim()
		const parsed = itemRequestSchema.safeParse({
			name,
			unit,
			categoryId,
			usualStoreId: storeId || null,
			minQuantity: trimmedMin === '' ? null : Number(trimmedMin),
		})
		if (!parsed.success) {
			const field = parsed.error.issues[0]?.path[0]
			setError(
				field === 'name'
					? '品目の名前を1〜60文字で入力してください。'
					: field === 'unit'
						? '単位を1〜10文字で入力してください。'
						: field === 'minQuantity'
							? '最低数は1以上の整数で入力してください。必需品にしないときは空にします。'
							: '入力を確かめてください。',
			)
			return
		}
		const twin = siblings.find((other) => other.id !== item?.id && sameName(other.name, parsed.data.name))
		if (twin) {
			setError(`「${twin.name}」はすでにあります。一覧から探してください。`)
			return
		}
		return attempt(
			async () => ({
				kind: 'saved',
				item: await (item ? updateItem(item.id, parsed.data) : createItem(parsed.data)),
			}),
			'保存できませんでした。もう一度お試しください。',
		)
	}

	return (
		<form className="card form" onSubmit={submit}>
			<h2>{item ? '品目を編集' : '品目を追加'}</h2>
			{error && <p className="error" role="alert">{error}</p>}
			<div className="field">
				<label htmlFor="item-name">名前</label>
				<input id="item-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" />
			</div>
			<div className="field">
				<label htmlFor="item-unit">単位</label>
				<input id="item-unit" value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={10} list="item-units" autoComplete="off" />
				<datalist id="item-units">
					{UNITS.map((u) => (
						<option key={u} value={u} />
					))}
				</datalist>
			</div>
			<div className="field">
				<label htmlFor="item-category">カテゴリ</label>
				<select id="item-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
					{categories.map((c) => (
						<option key={c.id} value={c.id}>
							{c.name}
						</option>
					))}
				</select>
			</div>
			<div className="field">
				<label htmlFor="item-min">最低数（空にすると必需品にしません）</label>
				<input
					id="item-min"
					type="number"
					inputMode="numeric"
					min={1}
					step={1}
					value={minQuantity}
					onChange={(e) => setMinQuantity(e.target.value)}
				/>
			</div>
			<div className="field">
				<label htmlFor="item-store">普段買う店</label>
				<select id="item-store" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
					<option value="">店未設定</option>
					{stores.map((s) => (
						<option key={s.id} value={s.id}>
							{s.name}
						</option>
					))}
				</select>
			</div>
			<div className="actions">
				<button className="btn pri" type="submit" disabled={busy}>
					保存
				</button>
				<button className="btn" type="button" onClick={() => onDone()} disabled={busy}>
					やめる
				</button>
			</div>
			{item &&
				(confirmingArchive ? (
					<div className="field">
						<p className="sub">この品目を一覧から消します。</p>
						<button
							className="btn danger"
							type="button"
							disabled={busy}
							onClick={() =>
								attempt(async () => {
									await archiveItem(item.id)
									return { kind: 'archived', id: item.id }
								}, '消せませんでした。もう一度お試しください。')
							}
						>
							消す
						</button>
					</div>
				) : (
					<button className="lnk danger-text" type="button" onClick={() => setConfirmingArchive(true)}>
						この品目を消す
					</button>
				))}
		</form>
	)
}
