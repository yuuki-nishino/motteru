import { useEffect, useRef, useState } from 'react'
import type { ShoppingEntryDto, StoreDto } from '../../shared/api'
import type { StoreId } from '../../shared/ids'
import { groupByStore } from '../../shared/shopping'
import { ShoppingRow } from './ShoppingRow'
import { StoreNameForm, StoreSheet } from './StoreSheet'

const NONE = 'none'
const DRAG_THRESHOLD = 8
const EDGE = 72
const TAB_BAR = 72
const SCROLL_STEP = 14
const GHOST_WIDTH = 240
const HANDLE_REACH = 24

type DropKey = StoreId | typeof NONE
const keyOf = (storeId: StoreId | null): DropKey => storeId ?? NONE

type Press = {
	pointerId: number
	entry: ShoppingEntryDto
	startX: number
	startY: number
	height: number
	active: boolean
}

type Ghost = { entry: ShoppingEntryDto; left: number; top: number; height: number; over: DropKey | null }

const dropKeyAt = (x: number, y: number): DropKey | null =>
	(document
		.elementsFromPoint(x, y)
		.find((el) => el instanceof HTMLElement && el.dataset.drop !== undefined)
		?.getAttribute('data-drop') as DropKey | undefined) ?? null

function readCollapsed(storageKey: string): Set<string> {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
		return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [])
	} catch {
		return new Set()
	}
}

type Props = {
	householdId: string
	entries: readonly ShoppingEntryDto[]
	stores: readonly StoreDto[]
	pending: ReadonlySet<string>
	onCheck: (entry: ShoppingEntryDto) => void
	onRemove: (entry: ShoppingEntryDto) => void
	onMove: (entry: ShoppingEntryDto, storeId: StoreId | null) => void
	onAddStore: (name: string) => Promise<StoreDto>
}

export function StoreView({ householdId, entries, stores, pending, onCheck, onRemove, onMove, onAddStore }: Props) {
	const storageKey = `motteru:shopping-collapsed:${householdId}`
	const [collapsed, setCollapsed] = useState(() => readCollapsed(storageKey))
	const [ghost, setGhost] = useState<Ghost | null>(null)
	const [sheetFor, setSheetFor] = useState<string | null>(null)
	const [addingStore, setAddingStore] = useState(false)
	const press = useRef<Press | null>(null)
	const pointer = useRef({ x: 0, y: 0 })
	const suppressClick = useRef(false)

	const dragging = ghost !== null
	useEffect(() => {
		if (!dragging) return
		let frame = requestAnimationFrame(function tick() {
			const { x, y } = pointer.current
			if (y < EDGE) window.scrollBy(0, -SCROLL_STEP)
			else if (y > window.innerHeight - TAB_BAR - EDGE) window.scrollBy(0, SCROLL_STEP)
			const over = dropKeyAt(x, y)
			setGhost((current) => (current && current.over !== over ? { ...current, over } : current))
			frame = requestAnimationFrame(tick)
		})
		return () => cancelAnimationFrame(frame)
	}, [dragging])

	function toggle(key: string) {
		const next = new Set(collapsed)
		if (!next.delete(key)) next.add(key)
		setCollapsed(next)
		try {
			localStorage.setItem(storageKey, JSON.stringify([...next]))
		} catch {
			return
		}
	}

	function pointerDown(e: React.PointerEvent<HTMLButtonElement>, entry: ShoppingEntryDto) {
		if (e.pointerType === 'mouse' && e.button !== 0) return
		const rect = e.currentTarget.closest('li')?.getBoundingClientRect()
		if (!rect) return
		e.currentTarget.setPointerCapture(e.pointerId)
		pointer.current = { x: e.clientX, y: e.clientY }
		press.current = {
			pointerId: e.pointerId,
			entry,
			startX: e.clientX,
			startY: e.clientY,
			height: rect.height,
			active: false,
		}
	}

	function pointerMove(e: React.PointerEvent<HTMLButtonElement>) {
		const p = press.current
		if (!p || p.pointerId !== e.pointerId) return
		pointer.current = { x: e.clientX, y: e.clientY }
		if (!p.active && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) < DRAG_THRESHOLD) return
		p.active = true
		setGhost({
			entry: p.entry,
			left: Math.max(8, e.clientX + HANDLE_REACH - GHOST_WIDTH),
			top: e.clientY - p.height / 2,
			height: p.height,
			over: dropKeyAt(e.clientX, e.clientY),
		})
	}

	function pointerUp(e: React.PointerEvent<HTMLButtonElement>) {
		const p = press.current
		if (!p || p.pointerId !== e.pointerId) return
		press.current = null
		if (!p.active) return
		suppressClick.current = true
		setTimeout(() => {
			suppressClick.current = false
		})
		setGhost(null)
		const over = dropKeyAt(e.clientX, e.clientY)
		if (over !== null && over !== keyOf(p.entry.storeId)) onMove(p.entry, over === NONE ? null : over)
	}

	function pointerCancel() {
		press.current = null
		setGhost(null)
	}

	const sheetEntry = sheetFor ? entries.find((entry) => entry.id === sheetFor) : undefined

	return (
		<>
			{groupByStore(entries, stores).map((group) => {
				const key = keyOf(group.storeId)
				const isCollapsed = collapsed.has(key)
				const open = group.entries.filter((entry) => entry.state === 'open').length
				return (
					<section
						className={`sec${ghost?.over === key ? ' drop-over' : ''}`}
						key={key}
						aria-label={group.name}
						data-drop={key}
					>
						<h2>
							<button className="sec-toggle" type="button" aria-expanded={!isCollapsed} onClick={() => toggle(key)}>
								<span aria-hidden="true">{isCollapsed ? '▶' : '▼'}</span>
								<span>{group.name}</span>
							</button>
							<span>{open}件</span>
						</h2>
						{!isCollapsed &&
							(group.entries.length === 0 ? (
								<div className="card empty drop-hint">
									<span>この店で買うものはありません</span>
									<span className="sub">ほかの店の品目の ≡ をここへドラッグして移せます</span>
								</div>
							) : (
								<ul className="card list shopping">
									{group.entries.map((entry) => (
										<ShoppingRow
											key={entry.id}
											entry={entry}
											busy={pending.has(entry.id)}
											lifted={ghost?.entry.id === entry.id}
											onCheck={() => onCheck(entry)}
											onRemove={() => onRemove(entry)}
											handle={
												<button
													className="handle"
													type="button"
													aria-label={`${entry.name}の店を変える`}
													onPointerDown={(e) => pointerDown(e, entry)}
													onPointerMove={pointerMove}
													onPointerUp={pointerUp}
													onPointerCancel={pointerCancel}
													onContextMenu={(e) => e.preventDefault()}
													onClick={() => {
														if (!suppressClick.current) setSheetFor(entry.id)
													}}
												>
													≡
												</button>
											}
										/>
									))}
								</ul>
							))}
					</section>
				)
			})}
			{addingStore ? (
				<div className="card">
					<StoreNameForm
						onCancel={() => setAddingStore(false)}
						onAdd={async (name) => {
							await onAddStore(name)
							setAddingStore(false)
						}}
					/>
				</div>
			) : (
				<button className="btn" type="button" onClick={() => setAddingStore(true)}>
					＋ 店を追加
				</button>
			)}
			{ghost && (
				<div
					className="drag-ghost"
					aria-hidden="true"
					style={{ left: ghost.left, top: ghost.top, width: GHOST_WIDTH, height: ghost.height }}
				>
					<span>{ghost.entry.name}</span>
					<span>
						{ghost.entry.quantity}
						{ghost.entry.unit}
					</span>
				</div>
			)}
			{sheetEntry && (
				<StoreSheet
					entry={sheetEntry}
					stores={stores}
					onClose={() => setSheetFor(null)}
					onAddStore={onAddStore}
					onPick={(storeId) => {
						setSheetFor(null)
						onMove(sheetEntry, storeId)
					}}
				/>
			)}
		</>
	)
}
