import { type CategoryDto, MAX_STOCK_QUANTITY } from '../shared/api'
import { type CategoryId, type ItemId, type LocalDate, localDateSchema } from '../shared/ids'
import type { ItemRef } from '../shared/proposal'
import { type ApplyOperation, type ApplyProposalRequest, MAX_APPLY_OPERATIONS, type ProposalResponse } from '../shared/proposalApi'

export type DraftItem = { kind: 'existing'; itemId: ItemId } | { kind: 'new'; key: string }

export type Expiry = { kind: 'none' } | { kind: 'ai'; date: LocalDate } | { kind: 'user'; date: LocalDate }

type RowBase = { id: string; included: boolean; origin: DraftItem; item: DraftItem }

export type DraftRow =
	| (RowBase & { kind: 'restock'; quantity: number; expiry: Expiry })
	| (RowBase & { kind: 'consume'; amount: { kind: 'all' } | { kind: 'quantity'; quantity: number } })
	| (RowBase & { kind: 'addToList'; quantity: number | null })

export type NewItemDraft = { name: string; categoryId: CategoryId }

// Where the proposal came from. A receipt carries the date printed on it, which the user can edit
// (null = let the server use the day it is applied).
export type DraftOrigin = { kind: 'text' } | { kind: 'receipt'; purchasedOn: LocalDate | null }

export const receiptOrigin = (printed: LocalDate | null, today: LocalDate): DraftOrigin => ({
	kind: 'receipt',
	purchasedOn: printed ?? today,
})

export type Draft = {
	origin: DraftOrigin
	rows: readonly DraftRow[]
	newItems: Readonly<Record<string, NewItemDraft>>
	nextRowId: number
}

export type DraftAction =
	| { type: 'quantity'; rowId: string; quantity: number }
	| { type: 'expiry'; rowId: string; date: string }
	| { type: 'include'; rowId: string; included: boolean }
	| { type: 'remap'; rowId: string; to: DraftItem }
	| { type: 'editNew'; key: string; patch: Partial<NewItemDraft> }
	| { type: 'listForConsume'; rowId: string }
	| { type: 'purchasedOn'; date: string; today: LocalDate }

export type Categories = readonly [CategoryDto, ...CategoryDto[]]

const normalize = (name: string) => name.normalize('NFKC').trim()

export function matchCategoryId(categoryName: string, categories: Categories): CategoryId {
	const wanted = normalize(categoryName)
	return (categories.find((c) => normalize(c.name) === wanted) ?? categories[0]).id
}

export const clampQuantity = (quantity: number) => Math.min(MAX_STOCK_QUANTITY, Math.max(1, Math.trunc(quantity)))

export const expiryDate = (expiry: Expiry): LocalDate | null => (expiry.kind === 'none' ? null : expiry.date)

const sameItem = (a: DraftItem, b: DraftItem) =>
	a.kind === 'existing' ? b.kind === 'existing' && a.itemId === b.itemId : b.kind === 'new' && a.key === b.key

// The 補充済み mark: a restock of an item whose shopping-list entry was bought within BOUGHT_VISIBLE_HOURS.
export const showsRestockedMark = (row: DraftRow, boughtRecently: boolean): boolean =>
	boughtRecently && row.included && row.kind === 'restock' && row.item.kind === 'existing'

export function draftFromProposal(
	proposal: ProposalResponse,
	categories: Categories,
	origin: DraftOrigin = { kind: 'text' },
): Draft {
	const newItems: Record<string, NewItemDraft> = {}
	const keyByName = new Map<string, string>()
	const resolve = (ref: ItemRef): DraftItem => {
		if (ref.kind === 'existing') return { kind: 'existing', itemId: ref.itemId as ItemId }
		const name = ref.name.trim()
		const known = keyByName.get(name)
		if (known) return { kind: 'new', key: known }
		const key = `n${keyByName.size + 1}`
		keyByName.set(name, key)
		newItems[key] = { name, categoryId: matchCategoryId(ref.categoryName, categories) }
		return { kind: 'new', key }
	}

	const rows = proposal.operations.map((op, index): DraftRow => {
		const base = { id: `r${index + 1}` }
		const item = resolve(op.item)
		const refs = { item, origin: item }
		switch (op.kind) {
			case 'restock':
				return {
					...base,
					...refs,
					kind: 'restock',
					included: true,
					quantity: op.quantity,
					expiry: op.expiresOn === null ? { kind: 'none' } : { kind: 'ai', date: op.expiresOn },
				}
			case 'consume':
				return {
					...base,
					...refs,
					kind: 'consume',
					included: item.kind === 'existing',
					amount: 'all' in op.amount ? { kind: 'all' } : { kind: 'quantity', quantity: op.amount.quantity },
				}
			case 'addToList':
				return { ...base, ...refs, kind: 'addToList', included: true, quantity: op.quantity }
		}
	})
	return { origin, rows, newItems, nextRowId: rows.length + 1 }
}

export const isActive = (row: DraftRow): boolean => row.included && !(row.kind === 'consume' && row.item.kind === 'new')

export const canInclude = (row: DraftRow): boolean => !(row.kind === 'consume' && row.item.kind === 'new')

const mapRow = (draft: Draft, rowId: string, update: (row: DraftRow) => DraftRow): Draft => ({
	...draft,
	rows: draft.rows.map((row) => (row.id === rowId ? update(row) : row)),
})

export function draftReducer(draft: Draft, action: DraftAction): Draft {
	switch (action.type) {
		case 'quantity':
			return mapRow(draft, action.rowId, (row) => {
				const quantity = clampQuantity(action.quantity)
				if (row.kind === 'consume') return row.amount.kind === 'all' ? row : { ...row, amount: { kind: 'quantity', quantity } }
				return { ...row, quantity }
			})
		case 'expiry':
			return mapRow(draft, action.rowId, (row) => {
				if (row.kind !== 'restock') return row
				const parsed = localDateSchema.safeParse(action.date)
				return { ...row, expiry: parsed.success ? { kind: 'user', date: parsed.data } : { kind: 'none' } }
			})
		case 'include':
			return mapRow(draft, action.rowId, (row) => ({ ...row, included: action.included && canInclude(row) }))
		case 'remap':
			return mapRow(draft, action.rowId, (row) => {
				if (action.to.kind === 'new' && !sameItem(action.to, row.origin)) return row
				const next = { ...row, item: action.to }
				return row.kind === 'consume' ? { ...next, included: action.to.kind === 'existing' } : next
			})
		case 'editNew': {
			const current = draft.newItems[action.key]
			if (!current) return draft
			return { ...draft, newItems: { ...draft.newItems, [action.key]: { ...current, ...action.patch } } }
		}
		case 'purchasedOn': {
			if (draft.origin.kind !== 'receipt') return draft
			const parsed = localDateSchema.safeParse(action.date)
			const purchasedOn = parsed.success ? (parsed.data > action.today ? action.today : parsed.data) : null
			return { ...draft, origin: { kind: 'receipt', purchasedOn } }
		}
		case 'listForConsume': {
			const source = draft.rows.find((row) => row.id === action.rowId)
			if (!source || source.kind !== 'consume' || source.item.kind !== 'existing') return draft
			if (draft.rows.some((row) => row.kind === 'addToList' && sameItem(row.item, source.item))) return draft
			const row: DraftRow = {
				id: `r${draft.nextRowId}`,
				kind: 'addToList',
				included: true,
				item: source.item,
				origin: source.item,
				quantity: null,
			}
			return { ...draft, rows: [...draft.rows, row], nextRowId: draft.nextRowId + 1 }
		}
	}
}

export const hasListRow = (draft: Draft, item: DraftItem) =>
	draft.rows.some((row) => row.kind === 'addToList' && sameItem(row.item, item))

export type ApplyBlocker = 'nothing' | 'blankName' | 'tooMany'

const usedNewKeys = (rows: readonly DraftRow[]): ReadonlySet<string> =>
	new Set(rows.flatMap((row) => (row.kind !== 'consume' && row.item.kind === 'new' ? [row.item.key] : [])))

export function applyBlocker(draft: Draft): ApplyBlocker | null {
	const active = draft.rows.filter(isActive)
	if (active.length === 0) return 'nothing'
	if (active.length > MAX_APPLY_OPERATIONS) return 'tooMany'
	for (const key of usedNewKeys(active)) {
		if ((draft.newItems[key]?.name.trim() ?? '') === '') return 'blankName'
	}
	return null
}

const toRef = (item: DraftItem) =>
	item.kind === 'existing' ? ({ kind: 'existing', itemId: item.itemId } as const) : ({ kind: 'new', key: item.key } as const)

export function toApplyRequest(draft: Draft, requestId: string): ApplyProposalRequest {
	const active = draft.rows.filter(isActive)
	const keys = usedNewKeys(active)
	const newItems = Object.entries(draft.newItems)
		.filter(([key]) => keys.has(key))
		.map(([key, n]) => ({ key, name: n.name.trim(), categoryId: n.categoryId }))
	const operations = active.flatMap((row): ApplyOperation[] => {
		switch (row.kind) {
			case 'restock':
				return [{ kind: 'restock', item: toRef(row.item), quantity: row.quantity, expiresOn: expiryDate(row.expiry) }]
			case 'consume':
				if (row.item.kind === 'new') return []
				return [
					{
						kind: 'consume',
						itemId: row.item.itemId,
						amount: row.amount.kind === 'all' ? { all: true } : { quantity: row.amount.quantity },
					},
				]
			case 'addToList':
				return [{ kind: 'addToList', item: toRef(row.item), quantity: row.quantity }]
		}
	})
	return draft.origin.kind === 'receipt'
		? { requestId, source: 'receipt', purchasedOn: draft.origin.purchasedOn, newItems, operations }
		: { requestId, source: 'text', newItems, operations }
}
