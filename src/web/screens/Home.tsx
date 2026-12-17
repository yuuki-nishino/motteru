import { useCallback, useEffect, useRef, useState } from 'react'
import type { HomeExpiringDto, HomeLowDto, HomeResponse } from '../../shared/api'
import { listQuantity } from '../../shared/stock'
import { addToShopping, fetchHome } from '../api'
import { FAILED_MESSAGE } from '../format'

type Props = { go: (to: string) => void }

const pillText = (daysLeft: number) =>
	daysLeft < 0 ? '期限切れ' : daysLeft === 0 ? '今日まで' : daysLeft === 1 ? '明日まで' : `あと${daysLeft}日`

const quantityText = (row: HomeExpiringDto) =>
	row.itemQuantity > row.remaining
		? `${row.itemQuantity}${row.unit}のうち${row.remaining}${row.unit}`
		: `${row.remaining}${row.unit}`

export function Home({ go }: Props) {
	const [data, setData] = useState<HomeResponse | null>(null)
	const [failed, setFailed] = useState(false)
	const [adding, setAdding] = useState<ReadonlySet<string>>(new Set())
	const [notice, setNotice] = useState<string | null>(null)

	const latestLoad = useRef(0)
	const load = useCallback(() => {
		const mine = ++latestLoad.current
		setFailed(false)
		return fetchHome().then(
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

	async function addLow(row: HomeLowDto) {
		setAdding((current) => new Set(current).add(row.itemId))
		setNotice(null)
		try {
			await addToShopping([{ itemId: row.itemId, quantity: listQuantity(row.quantity, row.minQuantity) }])
		} catch {
			setNotice(FAILED_MESSAGE)
		}
		await load()
		setAdding((current) => {
			const next = new Set(current)
			next.delete(row.itemId)
			return next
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

	return (
		<>
			<input
				className="ask"
				type="text"
				disabled
				aria-disabled="true"
				aria-label="入力欄"
				placeholder="「牛乳2本買った」のように書く・レシートを撮る"
			/>

			<section className="sec">
				<h2>
					<span>期限が近いもの</span>
					<a
						href="/inventory"
						onClick={(e) => {
							e.preventDefault()
							go('/inventory')
						}}
					>
						すべて見る
					</a>
				</h2>
				{data.expiring.length === 0 ? (
					<div className="card empty">期限が近いものはありません。</div>
				) : (
					<ul className="card list expiring">
						{data.expiring.map((row) => (
							<li key={row.lotId}>
								<button className="row home-row" type="button" onClick={() => go(`/inventory/${row.itemId}`)}>
									<span className="nm">
										{row.name}
										<span className="sub">{quantityText(row)}</span>
									</span>
									<span className={`pill${row.daysLeft <= 1 ? ' red' : ''}`}>{pillText(row.daysLeft)}</span>
								</button>
							</li>
						))}
					</ul>
				)}
			</section>

			<section className="sec">
				<h2>
					<span>必需品（残りわずか）</span>
				</h2>
				{notice && (
					<p className="error" role="alert">
						{notice}
					</p>
				)}
				{data.low.length === 0 ? (
					<div className="card empty">残りわずかの必需品はありません。</div>
				) : (
					<ul className="card list lows">
						{data.low.map((row) => (
							<li key={row.itemId} className="row">
								<span className="nm">
									{row.name}
									<span className="sub">
										残り {row.quantity} ／ 最低 {row.minQuantity}
										{row.unit}
									</span>
								</span>
								{row.onList ? (
									<span className="pill listed">追加済み</span>
								) : (
									<button className="btn pri" type="button" disabled={adding.has(row.itemId)} onClick={() => addLow(row)}>
										リストに追加
									</button>
								)}
							</li>
						))}
					</ul>
				)}
			</section>
		</>
	)
}
