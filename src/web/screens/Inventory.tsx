import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type InventoryItemDto, type InventoryResponse, MAX_CONSUME_LINES } from '../../shared/api'
import { listQuantity } from '../../shared/stock'
import { addToShopping, consume, fetchInventory, restock } from '../api'
import { FAILED_MESSAGE, monthDay, stockErrorMessage } from '../format'
import { ItemForm, type ItemFormResult } from './ItemForm'

type Sort = 'name' | 'category' | 'expiry'
type Mode = { kind: 'list' } | { kind: 'form' }
type Select = { selected: ReadonlySet<string>; confirming: boolean }

type Props = { go: (to: string) => void }

const byName = (a: InventoryItemDto, b: InventoryItemDto) => a.name.localeCompare(b.name, 'ja')

function byExpiry(a: InventoryItemDto, b: InventoryItemDto) {
	if (a.nearestExpiresOn !== b.nearestExpiresOn) {
		if (a.nearestExpiresOn === null) return 1
		if (b.nearestExpiresOn === null) return -1
		return a.nearestExpiresOn < b.nearestExpiresOn ? -1 : 1
	}
	return byName(a, b)
}

function shiftQuantity(data: InventoryResponse, id: string, delta: number): InventoryResponse {
	return { ...data, items: data.items.map((row) => (row.id === id ? { ...row, quantity: Math.max(0, row.quantity + delta) } : row)) }
}

function applyFormResult(data: InventoryResponse, result: ItemFormResult): InventoryResponse {
	if (result.kind === 'archived') return { ...data, items: data.items.filter((row) => row.id !== result.id) }
	const known = data.items.find((row) => row.id === result.item.id)
	const next = { ...result.item, quantity: known?.quantity ?? 0, nearestExpiresOn: known?.nearestExpiresOn ?? null }
	return { ...data, items: known ? data.items.map((row) => (row.id === next.id ? next : row)) : [...data.items, next] }
}

export function Inventory({ go }: Props) {
	const [data, setData] = useState<InventoryResponse | null>(null)
	const [failed, setFailed] = useState(false)
	const [mode, setMode] = useState<Mode>({ kind: 'list' })
	const [search, setSearch] = useState('')
	const [categoryId, setCategoryId] = useState<string | null>(null)
	const [sort, setSort] = useState<Sort>('name')
	const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
	const [notice, setNotice] = useState<string | null>(null)
	const [select, setSelect] = useState<Select | null>(null)
	const [zeroing, setZeroing] = useState(false)
	const [listing, setListing] = useState(false)
	const [info, setInfo] = useState<string | null>(null)

	const latestLoad = useRef(0)
	const load = useCallback(() => {
		const mine = ++latestLoad.current
		setFailed(false)
		return fetchInventory().then(
			(next) => {
				if (mine === latestLoad.current) setData(next)
			},
			() => {
				if (mine === latestLoad.current) setFailed(true)
			},
		)
	}, [])

	useEffect(() => {
		load()
	}, [load])

	const visible = useMemo(() => {
		if (!data) return []
		const query = search.trim().toLowerCase()
		const order = new Map(data.categories.map((c) => [c.id, c.sortOrder]))
		const matches = data.items.filter(
			(item) => (!categoryId || item.categoryId === categoryId) && item.name.toLowerCase().includes(query),
		)
		const compare =
			sort === 'name'
				? byName
				: sort === 'expiry'
					? byExpiry
					: (a: InventoryItemDto, b: InventoryItemDto) =>
							(order.get(a.categoryId) ?? 0) - (order.get(b.categoryId) ?? 0) || byName(a, b)
		return matches.sort(compare)
	}, [data, search, categoryId, sort])

	async function step(item: InventoryItemDto, direction: 'up' | 'down') {
		setPending((current) => new Set(current).add(item.id))
		setNotice(null)
		setInfo(null)
		setData((current) => current && shiftQuantity(current, item.id, direction === 'up' ? 1 : -1))
		try {
			const outcome =
				direction === 'up'
					? await restock({ itemId: item.id, quantity: 1, expiresOn: null })
					: await consume([{ itemId: item.id, quantity: 1 }])
			if (outcome.kind === 'refused') setNotice(stockErrorMessage(outcome.error))
		} catch {
			setNotice(FAILED_MESSAGE)
		}
		await load()
		setPending((current) => {
			const next = new Set(current)
			next.delete(item.id)
			return next
		})
	}

	async function zeroSelected(items: InventoryItemDto[]) {
		setZeroing(true)
		setNotice(null)
		setInfo(null)
		try {
			const outcome = await consume(items.map((item) => ({ itemId: item.id, all: true })))
			if (outcome.kind === 'refused') setNotice(stockErrorMessage(outcome.error))
			else setSelect(null)
		} catch {
			setNotice(FAILED_MESSAGE)
		}
		await load()
		setZeroing(false)
		setSelect((current) => current && { ...current, confirming: false })
	}

	async function listSelected(items: InventoryItemDto[]) {
		setListing(true)
		setNotice(null)
		setInfo(null)
		try {
			await addToShopping(items.map((item) => ({ itemId: item.id, quantity: listQuantity(item.quantity, item.minQuantity) })))
			setInfo(`${items.length}品目を買い物リストに追加しました。`)
			setSelect(null)
		} catch {
			setNotice(FAILED_MESSAGE)
		}
		await load()
		setListing(false)
	}

	function toggle(id: string) {
		setSelect((current) => {
			if (!current) return current
			const selected = new Set(current.selected)
			if (!selected.delete(id)) selected.add(id)
			return { selected, confirming: false }
		})
	}

	if (failed) {
		return (
			<div className="card empty">
				<p>読み込めませんでした。</p>
				<button className="btn" type="button" onClick={load}>
					もう一度読み込む
				</button>
			</div>
		)
	}
	if (!data) return <div className="card empty" aria-busy="true" />

	if (mode.kind === 'form') {
		return (
			<ItemForm
				item={null}
				categories={data.categories}
				stores={data.stores}
				siblings={data.items}
				onDone={(result) => {
					setMode({ kind: 'list' })
					if (result) setData(applyFormResult(data, result))
					load()
				}}
			/>
		)
	}

	const categoryName = new Map(data.categories.map((c) => [c.id, c.name]))
	const storeName = new Map(data.stores.map((s) => [s.id, s.name]))
	const chosen = select ? visible.filter((item) => select.selected.has(item.id)) : []
	const tooMany = chosen.length > MAX_CONSUME_LINES

	return (
		<>
			<div className="searchbar">
				<label className="search">
					<input
						type="search"
						placeholder="品目を探す"
						aria-label="品目を探す"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
				{!select && (
					<button className="btn pri" type="button" onClick={() => setMode({ kind: 'form' })}>
						＋ 追加
					</button>
				)}
			</div>
			<div className="chips" role="group" aria-label="カテゴリで絞り込む">
				<button className="chip" type="button" aria-pressed={categoryId === null} onClick={() => setCategoryId(null)}>
					すべて
				</button>
				{data.categories.map((c) => (
					<button
						key={c.id}
						className="chip"
						type="button"
						aria-pressed={categoryId === c.id}
						onClick={() => setCategoryId(c.id)}
					>
						{c.name}
					</button>
				))}
			</div>
			{select ? (
				<div className="bar">
					<span>{chosen.length}件を選択中</span>
					<span className="bar-actions">
						<button
							className="lnk"
							type="button"
							onClick={() => setSelect({ selected: new Set(visible.map((item) => item.id)), confirming: false })}
						>
							すべて選択
						</button>
						<button className="lnk" type="button" onClick={() => setSelect(null)}>
							完了
						</button>
					</span>
				</div>
			) : (
				<div className="bar">
					<span>{visible.length}品目</span>
					<span className="bar-actions">
						<button className="lnk" type="button" onClick={() => setSelect({ selected: new Set(), confirming: false })}>
							選択
						</button>
						<label>
							並び順{' '}
							<select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
								<option value="name">名前順</option>
								<option value="category">カテゴリ順</option>
								<option value="expiry">期限が近い順</option>
							</select>
						</label>
					</span>
				</div>
			)}
			{notice && (
				<p className="error" role="alert">
					{notice}
				</p>
			)}
			{info && (
				<p className="info" role="status">
					{info}
				</p>
			)}
			{visible.length === 0 ? (
				<div className="card empty">
					{data.items.length === 0 ? '品目がありません。「＋ 追加」から登録してください。' : '該当する品目がありません。'}
				</div>
			) : (
				<ul className="card list items">
					{visible.map((item) => {
						const label = (
							<>
								<span className="item-name">{item.name}</span>
								<span className="sub tags">
									{categoryName.get(item.categoryId)}
									{item.minQuantity !== null && <span className="pill">必需品</span>}
									{item.nearestExpiresOn && <span className="pill">{monthDay(item.nearestExpiresOn)}まで</span>}
									{item.usualStoreId && <span>{storeName.get(item.usualStoreId)}</span>}
								</span>
							</>
						)
						const count = (
							<span className="cnt">
								{item.quantity}
								{item.unit}
							</span>
						)
						if (select) {
							const on = select.selected.has(item.id)
							return (
								<li key={item.id}>
									<button
										className={`row itemrow pick${on ? ' on' : ''}`}
										type="button"
										aria-pressed={on}
										aria-label={`${item.name}を選択`}
										onClick={() => toggle(item.id)}
									>
										<span className="ck">
											<span className={`box${on ? ' on' : ''}`}>
												{on && (
													<svg className="chk" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
														<path d="M5 12l5 5 9-10" />
													</svg>
												)}
											</span>
										</span>
										<span className="nm">{label}</span>
										{count}
									</button>
								</li>
							)
						}
						const busy = pending.has(item.id)
						return (
							<li key={item.id} className="row itemrow">
								<button
									className="nm detail-link"
									type="button"
									aria-label={`${item.name}の詳細`}
									onClick={() => go(`/inventory/${item.id}`)}
								>
									{label}
								</button>
								<span className="step">
									<button
										className="sb"
										type="button"
										aria-label={`${item.name}を減らす`}
										disabled={busy || item.quantity === 0}
										onClick={() => step(item, 'down')}
									>
										<span>−</span>
									</button>
									{count}
									<button
										className="sb"
										type="button"
										aria-label={`${item.name}を増やす`}
										disabled={busy}
										onClick={() => step(item, 'up')}
									>
										<span>＋</span>
									</button>
								</span>
							</li>
						)
					})}
				</ul>
			)}
			{select && (
				<div className="acts-bar">
					{select.confirming && chosen.length > 0 ? (
						<>
							<p className="confirm-text">選んだ{chosen.length}品目の数をすべて0にします。</p>
							<div className="actions">
								<button className="btn danger grow" type="button" disabled={zeroing} onClick={() => zeroSelected(chosen)}>
									0にする
								</button>
								<button
									className="btn grow"
									type="button"
									disabled={zeroing}
									onClick={() => setSelect({ ...select, confirming: false })}
								>
									やめる
								</button>
							</div>
						</>
					) : (
						<>
							{tooMany && <p className="error">一度に選べるのは{MAX_CONSUME_LINES}品目までです。</p>}
							<div className="actions">
								<button
									className="btn grow"
									type="button"
									disabled={chosen.length === 0 || tooMany}
									onClick={() => setSelect({ ...select, confirming: true })}
								>
									数を0にする
								</button>
								<button
									className="btn pri grow"
									type="button"
									disabled={chosen.length === 0 || tooMany || listing}
									onClick={() => listSelected(chosen)}
								>
									買い物リストへ追加
								</button>
							</div>
						</>
					)}
				</div>
			)}
		</>
	)
}
