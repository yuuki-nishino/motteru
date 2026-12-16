import { type FormEvent, useCallback, useEffect, useState } from 'react'
import {
	type CategoryDto,
	type ItemDetailResponse,
	type LotDto,
	MAX_STOCK_QUANTITY,
	type StoreDto,
} from '../../shared/api'
import { listQuantity } from '../../shared/stock'
import { type StockOutcome, addToShopping, adjustLot, consume, fetchHousehold, fetchItemDetail, restock } from '../api'
import { FAILED_MESSAGE, monthDay, stockErrorMessage } from '../format'
import { ItemForm } from './ItemForm'

type Props = { itemId: string; go: (to: string, replace?: boolean) => void }
type Refs = { categories: CategoryDto[]; stores: StoreDto[] }
type Panel = { kind: 'none' } | { kind: 'edit' } | { kind: 'addLot' } | { kind: 'lot'; id: string }

const expiryLabel = (expiresOn: string | null) => (expiresOn ? `${monthDay(expiresOn)}まで` : '期限なし')

function parseQuantity(text: string, min: number): number | null {
	const value = Number(text)
	return text.trim() !== '' && Number.isInteger(value) && value >= min && value <= MAX_STOCK_QUANTITY ? value : null
}

type LotFormProps = {
	title: string
	unit: string
	minQuantity: number
	initialQuantity: string
	initialExpiresOn: string
	withPurchasedOn: boolean
	submitLabel: string
	busy: boolean
	onSubmit: (values: { quantity: number; expiresOn: string | null; purchasedOn: string | null }) => void
	onCancel: () => void
}

function LotForm(props: LotFormProps) {
	const [quantity, setQuantity] = useState(props.initialQuantity)
	const [expiresOn, setExpiresOn] = useState(props.initialExpiresOn)
	const [purchasedOn, setPurchasedOn] = useState('')
	const [error, setError] = useState<string | null>(null)

	function submit(event: FormEvent) {
		event.preventDefault()
		const parsed = parseQuantity(quantity, props.minQuantity)
		if (parsed === null) {
			setError(`個数は${props.minQuantity}以上${MAX_STOCK_QUANTITY}以下の整数で入力してください。`)
			return
		}
		setError(null)
		props.onSubmit({ quantity: parsed, expiresOn: expiresOn || null, purchasedOn: purchasedOn || null })
	}

	return (
		<form className="lot-form" onSubmit={submit}>
			<strong>{props.title}</strong>
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
			<div className="field">
				<label htmlFor="lot-quantity">個数（{props.unit}）</label>
				<input
					id="lot-quantity"
					type="number"
					inputMode="numeric"
					min={props.minQuantity}
					max={MAX_STOCK_QUANTITY}
					step={1}
					value={quantity}
					onChange={(e) => setQuantity(e.target.value)}
				/>
			</div>
			<div className="field">
				<label htmlFor="lot-expires">期限（空なら期限なし）</label>
				<input id="lot-expires" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
			</div>
			{props.withPurchasedOn && (
				<div className="field">
					<label htmlFor="lot-purchased">購入日（空なら今日）</label>
					<input id="lot-purchased" type="date" value={purchasedOn} onChange={(e) => setPurchasedOn(e.target.value)} />
				</div>
			)}
			<div className="actions">
				<button className="btn pri" type="submit" disabled={props.busy}>
					{props.submitLabel}
				</button>
				<button className="btn" type="button" onClick={props.onCancel} disabled={props.busy}>
					やめる
				</button>
			</div>
		</form>
	)
}

export function ItemDetail({ itemId, go }: Props) {
	const [detail, setDetail] = useState<ItemDetailResponse | null>(null)
	const [refs, setRefs] = useState<Refs | null>(null)
	const [failed, setFailed] = useState(false)
	const [panel, setPanel] = useState<Panel>({ kind: 'none' })
	const editing = panel.kind === 'lot'
	const [busy, setBusy] = useState(false)
	const [notice, setNotice] = useState<string | null>(null)

	const loadDetail = useCallback(
		() =>
			fetchItemDetail(itemId).then(
				(next) => {
					if (next) setDetail(next)
					else go('/inventory', true)
				},
				() => setFailed(true),
			),
		[itemId, go],
	)

	const loadAll = useCallback(() => {
		setFailed(false)
		return Promise.all([loadDetail(), fetchHousehold().then(({ categories, stores }) => setRefs({ categories, stores }))]).catch(
			() => setFailed(true),
		)
	}, [loadDetail])

	useEffect(() => {
		loadAll()
	}, [loadAll])

	async function run(operation: () => Promise<StockOutcome<unknown>>): Promise<boolean> {
		setBusy(true)
		setNotice(null)
		let ok = false
		try {
			const outcome = await operation()
			if (outcome.kind === 'ok') ok = true
			else setNotice(stockErrorMessage(outcome.error))
		} catch {
			setNotice(FAILED_MESSAGE)
		}
		await loadDetail()
		setBusy(false)
		return ok
	}

	const back = (
		<a
			className="back"
			href="/inventory"
			aria-label="在庫一覧に戻る"
			onClick={(e) => {
				e.preventDefault()
				go('/inventory')
			}}
		>
			<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1E1E1C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
				<path d="M15 5l-7 7 7 7" />
			</svg>
		</a>
	)

	if (failed) {
		return (
			<>
				<header className="hd detail-hd">{back}</header>
				<main className="body">
					<div className="card empty">
						<p>読み込めませんでした。</p>
						<button className="btn" type="button" onClick={loadAll}>
							もう一度読み込む
						</button>
					</div>
				</main>
			</>
		)
	}
	if (!detail || !refs) {
		return (
			<>
				<header className="hd detail-hd">{back}</header>
				<main className="body">
					<div className="card empty" aria-busy="true" />
				</main>
			</>
		)
	}

	const { item, quantity, lots, onList } = detail
	const closePanel = () => setPanel({ kind: 'none' })

	async function addToList() {
		setBusy(true)
		setNotice(null)
		try {
			await addToShopping([{ itemId: item.id, quantity: listQuantity(quantity, item.minQuantity) }])
		} catch {
			setNotice(FAILED_MESSAGE)
		}
		await loadDetail()
		setBusy(false)
	}

	if (panel.kind === 'edit') {
		return (
			<>
				<header className="hd detail-hd">{back}</header>
				<main className="body">
					<ItemForm
						item={item}
						categories={refs.categories}
						stores={refs.stores}
						onDone={() => {
							closePanel()
							loadAll()
						}}
					/>
				</main>
			</>
		)
	}

	const categoryName = refs.categories.find((c) => c.id === item.categoryId)?.name ?? ''
	const storeName = refs.stores.find((s) => s.id === item.usualStoreId)?.name ?? '店未設定'

	return (
		<>
			<header className="hd detail-hd">
				{back}
				<h1>{item.name}</h1>
				<button className="btn" type="button" onClick={() => setPanel({ kind: 'edit' })}>
					編集
				</button>
			</header>
			<main className="body">
				{notice && (
					<p className="error" role="alert">
						{notice}
					</p>
				)}
				<div className="card total">
					<div className="total-num">
						<span className="sub">いまの数</span>
						<span className="big" aria-live="polite">
							{quantity}
							<span className="big-unit"> {item.unit}</span>
						</span>
					</div>
					<div className="step-big">
						<button
							className="sbtn"
							type="button"
							aria-label={`${item.name}を減らす`}
							disabled={busy || editing || quantity === 0}
							onClick={() => run(() => consume([{ itemId: item.id, quantity: 1 }]))}
						>
							−
						</button>
						<button
							className="sbtn"
							type="button"
							aria-label={`${item.name}を増やす`}
							disabled={busy}
							onClick={() => run(() => restock({ itemId: item.id, quantity: 1, expiresOn: null }))}
						>
							＋
						</button>
					</div>
				</div>
				<section className="sec">
					<h2>買ったまとまり（期限が近い順に減る）</h2>
					{lots.length === 0 ? (
						<div className="card empty">在庫はありません。</div>
					) : (
						<ul className="card list lots">
							{lots.map((lot: LotDto, index) =>
								panel.kind === 'lot' && panel.id === lot.id ? (
									<li key={lot.id} className="row editing">
										<div className="editor">
											<LotForm
												title={`${monthDay(lot.purchasedOn)}に買った分を直す`}
												unit={item.unit}
												minQuantity={0}
												initialQuantity={String(lot.remaining)}
												initialExpiresOn={lot.expiresOn ?? ''}
												withPurchasedOn={false}
												submitLabel="保存"
												busy={busy}
												onSubmit={async ({ quantity: remaining, expiresOn }) => {
													if (await run(() => adjustLot(lot.id, { remaining, expiresOn }))) closePanel()
												}}
												onCancel={closePanel}
											/>
										</div>
									</li>
								) : (
									<li key={lot.id} className="row lot">
										<span className="k">
											{monthDay(lot.purchasedOn)}に買った
											<span className="sub lot-qty">
												{lot.remaining}
												{item.unit}
											</span>
										</span>
										<span className={index === 0 && lot.expiresOn ? 'pill' : 'v'}>{expiryLabel(lot.expiresOn)}</span>
										<button
											className="lnk"
											type="button"
											aria-label={`${monthDay(lot.purchasedOn)}に買った（${expiryLabel(lot.expiresOn)}）を直す`}
											disabled={busy}
											onClick={() => setPanel({ kind: 'lot', id: lot.id })}
										>
											直す
										</button>
									</li>
								),
							)}
						</ul>
					)}
					{panel.kind === 'addLot' ? (
						<div className="card add-lot">
							<LotForm
								title="買ったまとまりを追加"
								unit={item.unit}
								minQuantity={1}
								initialQuantity="1"
								initialExpiresOn=""
								withPurchasedOn
								submitLabel="追加"
								busy={busy}
								onSubmit={async ({ quantity: amount, expiresOn, purchasedOn }) => {
									const ok = await run(() =>
										restock({ itemId: item.id, quantity: amount, expiresOn, ...(purchasedOn ? { purchasedOn } : {}) }),
									)
									if (ok) closePanel()
								}}
								onCancel={closePanel}
							/>
						</div>
					) : (
						<button className="btn add-lot-btn" type="button" onClick={() => setPanel({ kind: 'addLot' })}>
							＋ 買ったまとまりを追加
						</button>
					)}
				</section>
				<section className="sec">
					<h2>設定</h2>
					<div className="card list">
						<div className="row">
							<span className="k">カテゴリ</span>
							<span className="v">{categoryName}</span>
						</div>
						<div className="row">
							<span className="k">必需品の最低数</span>
							<span className="v">{item.minQuantity === null ? '設定なし' : `${item.minQuantity}${item.unit}`}</span>
						</div>
						<div className="row">
							<span className="k">普段買う店</span>
							<span className="v">{storeName}</span>
						</div>
					</div>
				</section>
				<div className="actions">
					<button
						className="btn grow"
						type="button"
						disabled={busy || editing || quantity === 0}
						onClick={() => run(() => consume([{ itemId: item.id, all: true }]))}
					>
						使い切った
					</button>
					<button className="btn pri grow" type="button" disabled={busy || editing || onList} onClick={addToList}>
						{onList ? '追加済み' : '買い物リストへ'}
					</button>
				</div>
			</main>
		</>
	)
}
