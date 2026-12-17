import type { ReactNode } from 'react'
import type { ShoppingEntryDto } from '../../shared/api'
import { boughtLabel } from '../../shared/shopping'

type Props = {
	entry: ShoppingEntryDto
	busy: boolean
	lifted?: boolean
	handle?: ReactNode
	onCheck: () => void
	onRemove: () => void
}

export function ShoppingRow({ entry, busy, lifted, handle, onCheck, onRemove }: Props) {
	const bought = entry.state === 'bought'
	return (
		<li className={`row shop-row${bought ? ' bought' : ''}${lifted ? ' lifted' : ''}`}>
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
					{bought && entry.boughtAt
						? boughtLabel(entry.boughtAt, entry.boughtBy)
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
			{!bought && handle}
		</li>
	)
}
