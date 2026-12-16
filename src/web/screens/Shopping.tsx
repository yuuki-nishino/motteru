import { useCallback, useEffect, useRef, useState } from 'react'
import type { ShoppingEntryDto, ShoppingResponse } from '../../shared/api'
import { NO_STORE_LABEL, groupByStore } from '../../shared/shopping'
import { fetchShopping, removeFromShopping } from '../api'
import { FAILED_MESSAGE } from '../format'
import { ShoppingCheck } from './ShoppingCheck'

type View = 'store' | 'all'

function Row({
	entry,
	busy,
	onCheck,
	onRemove,
}: {
	entry: ShoppingEntryDto
	busy: boolean
	onCheck: () => void
	onRemove: () => void
}) {
	const bought = entry.state === 'bought'
	return (
		<li className={`row shop-row${bought ? ' bought' : ''}`}>
			{bought ? (
				<span className="chk-btn">
					<span className="box on">
						<svg className="chk" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
							<path d="M5 12l5 5 9-10" />
						</svg>
					</span>
				</span>
			) : (
				<button className="chk-btn" type="button" aria-label={`${entry.name}を買った`} disabled={busy} onClick={onCheck}>
					<span className="box" />
				</button>
			)}
			<span className="nm">
				<span className={bought ? 'done' : undefined}>{entry.name}</span>
				<span className="sub">
					{bought
						? '補充済み'
						: `残り${entry.itemQuantity}${entry.unit}${entry.minQuantity !== null ? '・必需品' : ''}`}
				</span>
			</span>
			<span className={`cnt${bought ? ' done' : ''}`}>
				{entry.quantity}
				{entry.unit}
			</span>
			{!bought && (
				<button className="lnk" type="button" aria-label={`${entry.name}を外す`} disabled={busy} onClick={onRemove}>
					外す
				</button>
			)}
		</li>
	)
}

export function Shopping() {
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
				<Row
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
				<p className="error" role="alert">
					{notice}
				</p>
			)}
			{failed && (
				<p className="error" role="alert">
					最新の状態を読み込めませんでした。
				</p>
			)}
			{data.entries.length === 0 ? (
				<div className="card empty">買い物リストは空です。ホームや在庫から追加できます。</div>
			) : view === 'store' ? (
				groupByStore(data.entries, data.stores).map((group) => (
					<section className="sec" key={group.storeId ?? NO_STORE_LABEL} aria-label={group.name}>
						<h2>
							<span>{group.name}</span>
							<span>{group.entries.filter((entry) => entry.state === 'open').length}件</span>
						</h2>
						{rows(group.entries)}
					</section>
				))
			) : (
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
