import { useEffect, useMemo, useReducer, useState } from 'react'
import { type InventoryResponse, MAX_STOCK_QUANTITY, type ShoppingResponse, type StockError } from '../../shared/api'
import { listQuantity, todayInTokyo } from '../../shared/stock'
import type { ProposalResponse } from '../../shared/proposalApi'
import { applyProposal, fetchInventory, fetchShopping } from '../api'
import { FAILED_MESSAGE, monthDay, stockErrorMessage } from '../format'
import {
	type Categories,
	type Draft,
	type DraftAction,
	type DraftOrigin,
	type DraftRow,
	applyBlocker,
	canInclude,
	draftFromProposal,
	draftReducer,
	expiryDate,
	hasListRow,
	isActive,
	showsRestockedMark,
	toApplyRequest,
} from '../proposalDraft'

type Props = {
	proposal: ProposalResponse
	origin: DraftOrigin
	text: string
	onBack: () => void
	onCancel: () => void
	onApplied: () => void
}

type ItemInfo = {
	name: string
	unit: string
	quantity: number
	minQuantity: number | null
	onList: boolean
	boughtRecently: boolean
	storeName: string | null
}

type Load =
	| { kind: 'loading' }
	| { kind: 'failed' }
	| { kind: 'ready'; inventory: InventoryResponse; shopping: ShoppingResponse; categories: Categories }

// The server makes a new item with this unit; the proposal does not carry one.
const NEW_ITEM_UNIT = '個'

const SECTIONS = [
	{ kind: 'restock', title: '補充' },
	{ kind: 'consume', title: '消費' },
	{ kind: 'addToList', title: '買い物リストに追加' },
] as const

const BLOCKER_MESSAGE = {
	nothing: null,
	blankName: '新しい品目の名前を入力してください。',
	tooMany: '一度に反映できるのは100件までです。いくつか外してください。',
} as const

// リストの印は、案が指した品目だけでなく、当てはめ直しで選べる全品目に要るので、買い物リストから引く。
// GET /api/shopping は、まだ買っていない項目と、BOUGHT_VISIBLE_HOURS 以内に買った項目を返す。
function itemInfos(inventory: InventoryResponse, shopping: ShoppingResponse, proposal: ProposalResponse): ReadonlyMap<string, ItemInfo> {
	const storeName = new Map(inventory.stores.map((store) => [store.id as string, store.name]))
	const listed = (state: 'open' | 'bought') => new Set<string>(shopping.entries.filter((entry) => entry.state === state).map((entry) => entry.itemId))
	const open = listed('open')
	const bought = listed('bought')
	const infos = new Map<string, ItemInfo>()
	for (const item of inventory.items) {
		infos.set(item.id, {
			name: item.name,
			unit: item.unit,
			quantity: item.quantity,
			minQuantity: item.minQuantity,
			onList: open.has(item.id),
			boughtRecently: bought.has(item.id),
			storeName: (item.usualStoreId && storeName.get(item.usualStoreId)) || null,
		})
	}
	for (const item of proposal.items) {
		const known = infos.get(item.id)
		infos.set(item.id, {
			name: item.name,
			unit: known?.unit ?? '',
			quantity: item.quantity,
			minQuantity: item.minQuantity,
			onList: open.has(item.id),
			boughtRecently: bought.has(item.id),
			storeName: item.usualStoreName,
		})
	}
	return infos
}

function applyErrorMessage(error: StockError, infos: ReadonlyMap<string, ItemInfo>): string {
	switch (error.error) {
		case 'insufficient_stock': {
			const info = infos.get(error.itemId)
			return `${info?.name ?? '品目'}の在庫が足りません。残りは${error.available}${info?.unit ?? ''}です。数を直すか、外してください。`
		}
		case 'itemNotFound':
		case 'lotNotFound':
			return '見つからない品目があります。品目を当てはめ直すか、外してください。'
		case 'conflict':
			return stockErrorMessage(error)
	}
}

function Icon({ path }: { path: string }) {
	return (
		<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5E5D58" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d={path} />
		</svg>
	)
}

export function Confirm({ proposal, origin, text, onBack, onCancel, onApplied }: Props) {
	const [load, setLoad] = useState<Load>({ kind: 'loading' })
	const [attempt, setAttempt] = useState(0)

	useEffect(() => {
		let live = true
		setLoad({ kind: 'loading' })
		Promise.all([fetchInventory(), fetchShopping()]).then(
			([inventory, shopping]) => {
				if (!live) return
				const [first, ...rest] = inventory.categories
				setLoad(first ? { kind: 'ready', inventory, shopping, categories: [first, ...rest] } : { kind: 'failed' })
			},
			() => live && setLoad({ kind: 'failed' }),
		)
		return () => {
			live = false
		}
	}, [attempt])

	return (
		<div className="confirm" role="dialog" aria-modal="true" aria-label="AI の案の確認">
			<div className="confirm-in">
				<header className="hd detail-hd">
					<button className="back" type="button" aria-label="入力に戻る" onClick={onBack}>
						<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1E1E1C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
							<path d="M15 5l-7 7 7 7" />
						</svg>
					</button>
					<h1>この内容で反映しますか？</h1>
				</header>
				<p className="src">{origin.kind === 'receipt' ? 'レシートの写真から' : `入力：「${text}」`}</p>
				{load.kind === 'ready' ? (
					<Review proposal={proposal} origin={origin} inventory={load.inventory} shopping={load.shopping} categories={load.categories} onCancel={onCancel} onApplied={onApplied} />
				) : (
					<>
						<main className="cf-body">
							{load.kind === 'failed' ? (
								<div className="card empty">
									<p>読み込めませんでした。</p>
									<button className="btn" type="button" onClick={() => setAttempt((n) => n + 1)}>
										もう一度読み込む
									</button>
								</div>
							) : (
								<div className="card empty" aria-busy="true" />
							)}
						</main>
						<div className="foot">
							<button className="btn" type="button" onClick={onCancel}>
								やめる
							</button>
						</div>
					</>
				)}
			</div>
		</div>
	)
}

type ReviewProps = {
	proposal: ProposalResponse
	origin: DraftOrigin
	inventory: InventoryResponse
	shopping: ShoppingResponse
	categories: Categories
	onCancel: () => void
	onApplied: () => void
}

function Review({ proposal, origin, inventory, shopping, categories, onCancel, onApplied }: ReviewProps) {
	const [draft, dispatch] = useReducer(draftReducer, undefined, () => draftFromProposal(proposal, categories, origin))
	const [requestId] = useState(() => crypto.randomUUID())
	const [editing, setEditing] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const infos = useMemo(() => itemInfos(inventory, shopping, proposal), [inventory, shopping, proposal])
	const sortedItems = useMemo(
		() => [...inventory.items].sort((a, b) => a.name.localeCompare(b.name, 'ja')),
		[inventory.items],
	)

	const today = todayInTokyo(new Date())
	const count = draft.rows.filter(isActive).length
	const blocker = applyBlocker(draft)
	const blockerMessage = blocker && BLOCKER_MESSAGE[blocker]

	async function apply() {
		setBusy(true)
		setError(null)
		try {
			const outcome = await applyProposal(toApplyRequest(draft, requestId))
			if (outcome.kind === 'ok') return onApplied()
			setError(applyErrorMessage(outcome.error, infos))
		} catch {
			setError(FAILED_MESSAGE)
		}
		setBusy(false)
	}

	return (
		<>
			<main className="cf-body">
				{error && (
					<p className="error notice" role="alert">
						{error}
					</p>
				)}
				{blockerMessage && <p className="info">{blockerMessage}</p>}
				{draft.origin.kind === 'receipt' && (
					<div className="card field purchase-date">
						<label htmlFor="purchased-on">購入日</label>
						<input
							id="purchased-on"
							type="date"
							value={draft.origin.purchasedOn ?? ''}
							max={today}
							disabled={busy}
							onChange={(e) => dispatch({ type: 'purchasedOn', date: e.target.value, today })}
						/>
						<span className="sub">レシートに印字された日付です。読み取れなかったときは、今日になります</span>
					</div>
				)}
				{draft.rows.length === 0 && <div className="card empty">反映できる内容が見つかりませんでした。</div>}
				{SECTIONS.map(({ kind, title }) => {
					const rows = draft.rows.filter((row) => row.kind === kind)
					if (rows.length === 0) return null
					return (
						<section className="sec" key={kind} aria-label={title}>
							<h2>{title}</h2>
							<ul className="card list cf-list">
								{rows.map((row) => (
									<ConfirmRow
										key={row.id}
										row={row}
										draft={draft}
										dispatch={dispatch}
										infos={infos}
										items={sortedItems}
										categories={categories}
										open={editing === row.id}
										busy={busy}
										onToggle={() => setEditing((current) => (current === row.id ? null : row.id))}
									/>
								))}
							</ul>
						</section>
					)
				})}
			</main>
			<div className="foot">
				<button className="btn" type="button" disabled={busy} onClick={onCancel}>
					やめる
				</button>
				<button className="btn pri apply" type="button" disabled={busy || blocker !== null} onClick={apply}>
					{count}件を反映
				</button>
			</div>
		</>
	)
}

type RowProps = {
	row: DraftRow
	draft: Draft
	dispatch: (action: DraftAction) => void
	infos: ReadonlyMap<string, ItemInfo>
	items: InventoryResponse['items']
	categories: Categories
	open: boolean
	busy: boolean
	onToggle: () => void
}

function ConfirmRow({ row, draft, dispatch, infos, items, categories, open, busy, onToggle }: RowProps) {
	const info = row.item.kind === 'existing' ? infos.get(row.item.itemId) : undefined
	const isNew = row.item.kind === 'new'
	const newKey = row.item.kind === 'new' ? row.item.key : null
	const created = newKey === null ? undefined : draft.newItems[newKey]
	const fresh = row.kind === 'consume' ? undefined : created
	const name = created?.name.trim() || info?.name || (isNew ? '名前なし' : '不明な品目')
	const unit = isNew ? NEW_ITEM_UNIT : (info?.unit ?? '')
	const category = fresh && categories.find((c) => c.id === fresh.categoryId)?.name
	const listDefault = info ? listQuantity(info.quantity, info.minQuantity) : 1

	const expiryText =
		row.kind === 'restock'
			? (() => {
					const date = expiryDate(row.expiry)
					return date ? `期限 ${monthDay(date)}` : '期限なし'
				})()
			: null

	let sub: React.ReactNode
	let qty: string
	if (row.kind === 'restock') {
		sub = (
			<span className="sub">
				{category && `${category}・`}
				{expiryText}
				{row.expiry.kind === 'ai' && <span className="ai">AI推定</span>}
			</span>
		)
		qty = `＋${row.quantity}${unit}`
	} else if (row.kind === 'consume') {
		const have = info?.quantity ?? 0
		const left = row.amount.kind === 'all' ? 0 : Math.max(0, have - row.amount.quantity)
		sub = (
			<span className="sub">
				{row.item.kind === 'new'
					? '在庫にない品目'
					: `${row.amount.kind === 'all' ? '使い切り' : '使う'}（${have}${unit} → ${left}${unit}）`}
			</span>
		)
		qty = `−${row.amount.kind === 'all' ? have : row.amount.quantity}${unit}`
	} else {
		sub = <span className="sub">{[category, info?.storeName].filter(Boolean).join('・') || '店未設定'}</span>
		qty = `${row.quantity ?? listDefault}${unit}`
	}

	const stepperValue =
		row.kind === 'restock' ? row.quantity : row.kind === 'consume' ? (row.amount.kind === 'quantity' ? row.amount.quantity : null) : (row.quantity ?? listDefault)

	const showListNote =
		row.included &&
		row.kind === 'consume' &&
		row.amount.kind === 'all' &&
		row.item.kind === 'existing' &&
		info?.minQuantity != null &&
		!info.onList &&
		!hasListRow(draft, row.item)
	const restocked = showsRestockedMark(row, info?.boughtRecently ?? false)
	const showBoughtNote = row.included && row.kind === 'restock' && row.item.kind === 'existing' && info?.onList

	const mapTarget = row.item.kind === 'new' ? 'new' : row.item.itemId
	const originName = row.origin.kind === 'new' ? draft.newItems[row.origin.key]?.name : undefined

	return (
		<li className={row.included ? undefined : 'off'}>
			<div className="crow">
				<span className="nm">
					<span className="nmt">
						{name}
						{row.item.kind === 'new' && <span className="newb">新しい品目</span>}
						{restocked && <span className="restocked">補充済み</span>}
					</span>
					{sub}
				</span>
				<span className="qty">{qty}</span>
				<button className="ib" type="button" aria-label={`${name}を直す`} aria-expanded={open} disabled={busy} onClick={onToggle}>
					<Icon path="M4 20h4L19 9l-4-4L4 16z" />
				</button>
				{row.included ? (
					<button className="ib" type="button" aria-label={`${name}を取り込まない`} disabled={busy} onClick={() => dispatch({ type: 'include', rowId: row.id, included: false })}>
						<Icon path="M6 6l12 12M18 6L6 18" />
					</button>
				) : (
					<button className="ib back-in" type="button" aria-label={`${name}を戻す`} disabled={busy || !canInclude(row)} onClick={() => dispatch({ type: 'include', rowId: row.id, included: true })}>
						戻す
					</button>
				)}
			</div>
			{restocked && <div className="note">買い物リストで補充済みです。二重に補充しないなら外してください</div>}
			{showBoughtNote && <div className="note">買い物リストの「{name}」を買ったにします</div>}
			{showListNote && (
				<div className="note">
					{name}は必需品です。買い物リストにも入れますか？{' '}
					<button className="inline" type="button" disabled={busy} onClick={() => dispatch({ type: 'listForConsume', rowId: row.id })}>
						入れる
					</button>
				</div>
			)}
			{open && (
				<div className="edit">
					{newKey !== null && fresh && (
						<>
							<div className="field">
								<label htmlFor={`name-${row.id}`}>品目の名前</label>
								<input
									id={`name-${row.id}`}
									value={fresh.name}
									maxLength={60}
									autoComplete="off"
									disabled={busy}
									onChange={(e) => dispatch({ type: 'editNew', key: newKey, patch: { name: e.target.value } })}
								/>
							</div>
							<div className="field">
								<label htmlFor={`cat-${row.id}`}>カテゴリ</label>
								<select
									id={`cat-${row.id}`}
									value={fresh.categoryId}
									disabled={busy}
									onChange={(e) => {
										const picked = categories.find((c) => c.id === e.target.value)
										if (picked) dispatch({ type: 'editNew', key: newKey, patch: { categoryId: picked.id } })
									}}
								>
									{categories.map((c) => (
										<option key={c.id} value={c.id}>
											{c.name}
										</option>
									))}
								</select>
							</div>
						</>
					)}
					{stepperValue !== null && (
						<div className="field">
							<span className="lbl">{row.kind === 'consume' ? '使う数' : row.kind === 'restock' ? '買った数' : '個数'}</span>
							<div className="stepper">
								<button className="sbtn" type="button" aria-label="減らす" disabled={busy || stepperValue <= 1} onClick={() => dispatch({ type: 'quantity', rowId: row.id, quantity: stepperValue - 1 })}>
									−
								</button>
								<span className="val" aria-live="polite">
									{stepperValue}
									{unit}
								</span>
								<button className="sbtn" type="button" aria-label="増やす" disabled={busy || stepperValue >= MAX_STOCK_QUANTITY} onClick={() => dispatch({ type: 'quantity', rowId: row.id, quantity: stepperValue + 1 })}>
									＋
								</button>
							</div>
						</div>
					)}
					{row.kind === 'restock' && (
						<div className="field">
							<label htmlFor={`exp-${row.id}`}>期限（空なら期限なし）</label>
							<input id={`exp-${row.id}`} type="date" value={expiryDate(row.expiry) ?? ''} disabled={busy} onChange={(e) => dispatch({ type: 'expiry', rowId: row.id, date: e.target.value })} />
							{row.expiry.kind === 'ai' && <span className="sub">AI が推定した期限です。パッケージの日付があれば直してください</span>}
						</div>
					)}
					<div className="field">
						<label htmlFor={`map-${row.id}`}>当てはめ直す</label>
						<select
							id={`map-${row.id}`}
							value={mapTarget}
							disabled={busy}
							onChange={(e) => {
								const value = e.target.value
								if (value === 'new') dispatch({ type: 'remap', rowId: row.id, to: row.origin })
								else {
									const picked = items.find((i) => i.id === value)
									if (picked) dispatch({ type: 'remap', rowId: row.id, to: { kind: 'existing', itemId: picked.id } })
								}
							}}
						>
							{row.origin.kind === 'new' && <option value="new">新しい品目のまま{originName ? `（${originName}）` : ''}</option>}
							{items.map((i) => (
								<option key={i.id} value={i.id}>
									{i.name}
								</option>
							))}
						</select>
						{row.kind === 'consume' && row.item.kind === 'new' && (
							<span className="sub">在庫にない品目は消費できません。在庫の品目に当てはめると取り込めます</span>
						)}
					</div>
				</div>
			)}
		</li>
	)
}
