import { useCallback, useEffect, useRef, useState } from 'react'
import type { ShoppingEntryDto, ShoppingResponse, StoreDto } from '../../shared/api'
import type { StoreId } from '../../shared/ids'
import { NO_STORE_LABEL } from '../../shared/shopping'
import { changeItemStore, createStore, fetchShopping, removeFromShopping } from '../api'
import { FAILED_MESSAGE } from '../format'
import { ShoppingCheck } from './ShoppingCheck'
import { ShoppingRow } from './ShoppingRow'
import { StoreView } from './StoreView'

type View = 'store' | 'all'

export function Shopping({ householdId }: { householdId: string }) {
	const [data, setData] = useState<ShoppingResponse | null>(null)
	const [failed, setFailed] = useState(false)
	const [view, setView] = useState<View>('store')
	const [checking, setChecking] = useState<ShoppingEntryDto | null>(null)
	const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
	const [notice, setNotice] = useState<string | null>(null)

	const latestLoad = useRef(0)
	const load = useCallback(() => {
		const mine = ++latestLoad.current
		setFailed(false)
		return fetchShopping().then(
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

	async function remove(entry: ShoppingEntryDto) {
		setPending((current) => new Set(current).add(entry.id))
		setNotice(null)
		try {
			await removeFromShopping(entry.id)
		} catch {
			setNotice(FAILED_MESSAGE)
		}
		await load()
		setPending((current) => {
			const next = new Set(current)
			next.delete(entry.id)
			return next
		})
	}

	async function moveItem(entry: ShoppingEntryDto, storeId: StoreId | null) {
		if (entry.storeId === storeId) return
		const setStore = (to: StoreId | null) =>
			setData((current) =>
				current && {
					...current,
					entries: current.entries.map((e) => (e.itemId === entry.itemId ? { ...e, storeId: to } : e)),
				},
			)
		latestLoad.current++
		setNotice(null)
		setStore(storeId)
		try {
			await changeItemStore(entry.itemId, storeId)
		} catch {
			setStore(entry.storeId)
			setNotice(FAILED_MESSAGE)
		}
		await load()
	}

	async function addStore(name: string): Promise<StoreDto> {
		const created = await createStore(name)
		setData((current) => current && { ...current, stores: [...current.stores, created] })
		return created
	}

	if (failed && !data) {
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

	const storeName = new Map(data.stores.map((store) => [store.id, store.name]))
	const open = data.entries.filter((entry) => entry.state === 'open')
	const rows = (entries: ShoppingEntryDto[]) => (
		<ul className="card list shopping">
			{entries.map((entry) => (
				<ShoppingRow
					key={entry.id}
					entry={entry}
					busy={pending.has(entry.id)}
					onCheck={() => setChecking(entry)}
					onRemove={() => remove(entry)}
				/>
			))}
		</ul>
	)

	return (
		<>
			<div className="seg" role="group" aria-label="表示">
				<button type="button" aria-pressed={view === 'store'} onClick={() => setView('store')}>
					店ごと
				</button>
				<button type="button" aria-pressed={view === 'all'} onClick={() => setView('all')}>
					まとめて
				</button>
			</div>
			{notice && (
				<p className="error notice" role="alert">
					{notice}
				</p>
			)}
			{failed && (
				<p className="error" role="alert">
					最新の状態を読み込めませんでした。
				</p>
			)}
			{data.entries.length === 0 && <div className="card empty">買い物リストは空です。ホームや在庫から追加できます。</div>}
			{view === 'store' ? (
				<StoreView
					householdId={householdId}
					entries={data.entries}
					stores={data.stores}
					pending={pending}
					onCheck={setChecking}
					onRemove={remove}
					onMove={moveItem}
					onAddStore={addStore}
				/>
			) : data.entries.length > 0 && (
				<section className="sec" aria-label="まとめて">
					<h2>
						<span>すべて</span>
						<span>{open.length}件</span>
					</h2>
					{rows(data.entries)}
				</section>
			)}
			{checking && (
				<ShoppingCheck
					entry={checking}
					storeName={(checking.storeId && storeName.get(checking.storeId)) || NO_STORE_LABEL}
					onCancel={() => setChecking(null)}
					onDone={(message) => {
						setChecking(null)
						setNotice(message)
						load()
					}}
				/>
			)}
		</>
	)
}
