import { useCallback, useEffect, useMemo, useState } from 'react'
import type { InventoryItemDto, InventoryResponse } from '../../shared/api'
import { fetchInventory } from '../api'
import { ItemForm } from './ItemForm'

type Sort = 'name' | 'category'
type Mode = { kind: 'list' } | { kind: 'form'; item: InventoryItemDto | null }

const byName = (a: InventoryItemDto, b: InventoryItemDto) => a.name.localeCompare(b.name, 'ja')

export function Inventory() {
	const [data, setData] = useState<InventoryResponse | null>(null)
	const [failed, setFailed] = useState(false)
	const [mode, setMode] = useState<Mode>({ kind: 'list' })
	const [search, setSearch] = useState('')
	const [categoryId, setCategoryId] = useState<string | null>(null)
	const [sort, setSort] = useState<Sort>('name')

	const load = useCallback(() => {
		setFailed(false)
		fetchInventory().then(setData, () => setFailed(true))
	}, [])

	useEffect(load, [load])

	const visible = useMemo(() => {
		if (!data) return []
		const query = search.trim().toLowerCase()
		const order = new Map(data.categories.map((c) => [c.id, c.sortOrder]))
		const matches = data.items.filter(
			(item) => (!categoryId || item.categoryId === categoryId) && item.name.toLowerCase().includes(query),
		)
		return matches.sort(
			sort === 'name' ? byName : (a, b) => (order.get(a.categoryId) ?? 0) - (order.get(b.categoryId) ?? 0) || byName(a, b),
		)
	}, [data, search, categoryId, sort])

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
				item={mode.item}
				categories={data.categories}
				stores={data.stores}
				onDone={() => {
					setMode({ kind: 'list' })
					load()
				}}
			/>
		)
	}

	const categoryName = new Map(data.categories.map((c) => [c.id, c.name]))
	const storeName = new Map(data.stores.map((s) => [s.id, s.name]))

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
				<button className="btn pri" type="button" onClick={() => setMode({ kind: 'form', item: null })}>
					＋ 追加
				</button>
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
			<div className="bar">
				<span>{visible.length}品目</span>
				<label>
					並び順{' '}
					<select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
						<option value="name">名前順</option>
						<option value="category">カテゴリ順</option>
					</select>
				</label>
			</div>
			{visible.length === 0 ? (
				<div className="card empty">
					{data.items.length === 0 ? '品目がありません。「＋ 追加」から登録してください。' : '該当する品目がありません。'}
				</div>
			) : (
				<ul className="card list items">
					{visible.map((item) => (
						<li key={item.id}>
							<button
								className="row itemrow"
								type="button"
								aria-label={`${item.name}を編集`}
								onClick={() => setMode({ kind: 'form', item })}
							>
								<span className="nm">
									<span className="item-name">{item.name}</span>
									<span className="sub tags">
										{categoryName.get(item.categoryId)}
										{item.minQuantity !== null && <span className="pill">必需品</span>}
										{item.usualStoreId && <span>{storeName.get(item.usualStoreId)}</span>}
									</span>
								</span>
								<span className="cnt">
									{item.quantity}
									{item.unit}
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
		</>
	)
}
