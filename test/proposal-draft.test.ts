import { describe, expect, it } from 'vitest'
import type { CategoryDto } from '../src/shared/api'
import type { CategoryId, ItemId, LocalDate } from '../src/shared/ids'
import type { Operation } from '../src/shared/proposal'
import { applyProposalRequestSchema, type ProposalResponse } from '../src/shared/proposalApi'
import { formatYen } from '../src/web/format'
import {
	type Categories,
	type Draft,
	type DraftAction,
	applyBlocker,
	draftFromProposal,
	draftReducer,
	matchCategoryId,
	receiptOrigin,
	showsRestockedMark,
	toApplyRequest,
} from '../src/web/proposalDraft'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const category = (n: number, name: string): CategoryDto => ({ id: id(n) as CategoryId, name, sortOrder: n })
const categories: Categories = [category(1, '食品'), category(2, '生鮮食品'), category(3, '日用品')]
const milk = id(10) as ItemId
const soy = id(11) as ItemId
const REQUEST_ID = id(99)

const proposalOf = (operations: Operation[]): ProposalResponse => ({
	operations,
	items: [],
})

const mockSentence: Operation[] = [
	{ kind: 'restock', item: { kind: 'existing', itemId: milk }, quantity: 2, expiresOn: '2026-12-05' as LocalDate },
	{
		kind: 'restock',
		item: { kind: 'new', name: 'ヨーグルト', categoryName: '生鮮食品' },
		quantity: 1,
		expiresOn: '2026-12-08' as LocalDate,
	},
	{ kind: 'consume', item: { kind: 'existing', itemId: soy }, amount: { all: true } },
	{ kind: 'consume', item: { kind: 'new', name: 'ふりかけ', categoryName: '食品' }, amount: { quantity: 1 } },
	{ kind: 'addToList', item: { kind: 'new', name: 'ヨーグルト', categoryName: '生鮮食品' }, quantity: null },
]

const run = (draft: Draft, ...actions: DraftAction[]) => actions.reduce(draftReducer, draft)

describe('matchCategoryId', () => {
	it('matches by name ignoring width and spaces, else falls back to the first category', () => {
		expect(matchCategoryId(' 生鮮食品 ', categories)).toBe(categories[1]?.id)
		expect(matchCategoryId('日用品', categories)).toBe(categories[2]?.id)
		expect(matchCategoryId('その他', categories)).toBe(categories[0].id)
	})
})

describe('draftFromProposal', () => {
	const draft = draftFromProposal(proposalOf(mockSentence), categories)

	it('gives the same new item one key, with its category matched by name', () => {
		expect(Object.keys(draft.newItems)).toEqual(['n1', 'n2'])
		expect(draft.newItems.n1).toEqual({ name: 'ヨーグルト', categoryId: categories[1]?.id })
		expect(draft.rows[1]?.item).toEqual({ kind: 'new', key: 'n1' })
		expect(draft.rows[4]?.item).toEqual({ kind: 'new', key: 'n1' })
	})

	it('starts a consume of a new item excluded, and everything else included', () => {
		expect(draft.rows.map((row) => row.included)).toEqual([true, true, true, false, true])
	})

	it('keeps the AI expiry as an AI estimate', () => {
		expect(draft.rows[0]).toMatchObject({ kind: 'restock', expiry: { kind: 'ai', date: '2026-12-05' } })
	})
})

describe('toApplyRequest', () => {
	const draft = draftFromProposal(proposalOf(mockSentence), categories)

	it('builds a request the server schema accepts, leaving the excluded consume out', () => {
		const request = toApplyRequest(draft, REQUEST_ID)
		expect(applyProposalRequestSchema.safeParse(request).success).toBe(true)
		expect(request.newItems).toEqual([{ key: 'n1', name: 'ヨーグルト', categoryId: categories[1]?.id }])
		expect(request.operations).toEqual([
			{ kind: 'restock', item: { kind: 'existing', itemId: milk }, quantity: 2, expiresOn: '2026-12-05' },
			{ kind: 'restock', item: { kind: 'new', key: 'n1' }, quantity: 1, expiresOn: '2026-12-08' },
			{ kind: 'consume', itemId: soy, amount: { all: true } },
			{ kind: 'addToList', item: { kind: 'new', key: 'n1' }, quantity: null },
		])
		expect(request.source).toBe('text')
		expect(request.requestId).toBe(REQUEST_ID)
	})

	it('keeps the AI order of restocks and consumes, and puts an added 入れる row last', () => {
		const sentence: Operation[] = [
			{ kind: 'restock', item: { kind: 'existing', itemId: milk }, quantity: 3, expiresOn: null },
			{ kind: 'consume', item: { kind: 'existing', itemId: milk }, amount: { quantity: 1 } },
			{ kind: 'consume', item: { kind: 'existing', itemId: soy }, amount: { all: true } },
			{ kind: 'restock', item: { kind: 'existing', itemId: soy }, quantity: 1, expiresOn: null },
		]
		const base = draftFromProposal(proposalOf(sentence), categories)
		const next = run(base, { type: 'listForConsume', rowId: 'r3' }, { type: 'quantity', rowId: 'r1', quantity: 4 })
		expect(toApplyRequest(next, REQUEST_ID).operations.map((op) => op.kind)).toEqual(['restock', 'consume', 'consume', 'restock', 'addToList'])
	})

	it('drops a new item that no included row uses any more', () => {
		const next = run(
			draft,
			{ type: 'include', rowId: 'r2', included: false },
			{ type: 'include', rowId: 'r5', included: false },
		)
		expect(toApplyRequest(next, REQUEST_ID).newItems).toEqual([])
	})

	it('re-maps a new item to an existing one', () => {
		const next = run(draft, { type: 'remap', rowId: 'r2', to: { kind: 'existing', itemId: milk } })
		const request = toApplyRequest(next, REQUEST_ID)
		expect(request.operations[1]).toMatchObject({ kind: 'restock', item: { kind: 'existing', itemId: milk } })
		expect(request.newItems.map((n) => n.key)).toEqual(['n1'])
	})

	it('includes a consume once it is re-mapped to an existing item', () => {
		const next = run(draft, { type: 'remap', rowId: 'r4', to: { kind: 'existing', itemId: soy } })
		expect(toApplyRequest(next, REQUEST_ID).operations).toContainEqual({
			kind: 'consume',
			itemId: soy,
			amount: { quantity: 1 },
		})
	})

	it('never includes a consume of a new item, even when asked to', () => {
		const next = run(draft, { type: 'include', rowId: 'r4', included: true })
		expect(next.rows[3]?.included).toBe(false)
	})

	it('only maps back to the AI new item, not to an arbitrary key', () => {
		const next = run(draft, { type: 'remap', rowId: 'r1', to: { kind: 'new', key: 'n1' } })
		expect(next.rows[0]?.item).toEqual({ kind: 'existing', itemId: milk })
		const back = run(
			draft,
			{ type: 'remap', rowId: 'r2', to: { kind: 'existing', itemId: milk } },
			{ type: 'remap', rowId: 'r2', to: { kind: 'new', key: 'n1' } },
		)
		expect(back.rows[1]?.item).toEqual({ kind: 'new', key: 'n1' })
	})

	it('applies edits to quantity, expiry and the new item', () => {
		const next = run(
			draft,
			{ type: 'quantity', rowId: 'r1', quantity: 5000 },
			{ type: 'expiry', rowId: 'r1', date: '2026-12-20' },
			{ type: 'expiry', rowId: 'r2', date: '' },
			{ type: 'editNew', key: 'n1', patch: { name: ' 豆乳ヨーグルト ', categoryId: categories[0].id } },
		)
		const request = toApplyRequest(next, REQUEST_ID)
		expect(request.operations[0]).toMatchObject({ quantity: 999, expiresOn: '2026-12-20' })
		expect(request.operations[1]).toMatchObject({ expiresOn: null })
		expect(request.newItems).toEqual([{ key: 'n1', name: '豆乳ヨーグルト', categoryId: categories[0].id }])
	})

	it('adds one list row for a consumed necessity, and not twice', () => {
		const once = run(draft, { type: 'listForConsume', rowId: 'r3' }, { type: 'listForConsume', rowId: 'r3' })
		const added = toApplyRequest(once, REQUEST_ID).operations.filter((op) => op.kind === 'addToList')
		expect(added).toEqual([
			{ kind: 'addToList', item: { kind: 'new', key: 'n1' }, quantity: null },
			{ kind: 'addToList', item: { kind: 'existing', itemId: soy }, quantity: null },
		])
	})
})

describe('a receipt draft', () => {
	const restocks: Operation[] = [
		{ kind: 'restock', item: { kind: 'existing', itemId: milk }, quantity: 2, expiresOn: null },
		{ kind: 'restock', item: { kind: 'existing', itemId: soy }, quantity: 1, expiresOn: null },
	]
	const today = '2026-12-22' as LocalDate
	const draft = draftFromProposal(proposalOf(restocks), categories, receiptOrigin('2026-12-20' as LocalDate, today))

	it('applies as source receipt with the printed date, and the server schema accepts it', () => {
		const request = toApplyRequest(draft, REQUEST_ID)
		expect(request).toMatchObject({ source: 'receipt', purchasedOn: '2026-12-20' })
		expect(applyProposalRequestSchema.safeParse(request).success).toBe(true)
	})

	it('starts from today when nothing was printed', () => {
		expect(receiptOrigin(null, today)).toEqual({ kind: 'receipt', purchasedOn: today })
	})

	it('sends the edited date, clamps a future one to today, and sends null once cleared', () => {
		const sent = (...actions: DraftAction[]) => {
			const request = toApplyRequest(run(draft, ...actions), REQUEST_ID)
			return request.source === 'receipt' ? request.purchasedOn : 'not a receipt'
		}
		expect(sent({ type: 'purchasedOn', date: '2026-12-18', today })).toBe('2026-12-18')
		expect(sent({ type: 'purchasedOn', date: '2027-01-05', today })).toBe(today)
		expect(sent({ type: 'purchasedOn', date: '', today })).toBeNull()
	})

	it('keeps removed rows out of the request, so the 補充済み row can be dropped', () => {
		const next = run(draft, { type: 'include', rowId: 'r1', included: false })
		expect(toApplyRequest(next, REQUEST_ID).operations).toEqual([
			{ kind: 'restock', item: { kind: 'existing', itemId: soy }, quantity: 1, expiresOn: null },
		])
	})

	it('leaves a text draft as source text and ignores the date action', () => {
		const text = draftFromProposal(proposalOf(restocks), categories)
		expect(toApplyRequest(text, REQUEST_ID).source).toBe('text')
		expect(run(text, { type: 'purchasedOn', date: '2026-12-18', today })).toBe(text)
	})
})

describe('showsRestockedMark', () => {
	const draft = draftFromProposal(proposalOf(mockSentence), categories)
	const [restock, , consume] = draft.rows

	it('marks an included restock of an existing item that was bought recently', () => {
		expect(restock && showsRestockedMark(restock, true)).toBe(true)
		expect(restock && showsRestockedMark(restock, false)).toBe(false)
	})

	it('does not mark a consume, a new item, or a row the user removed', () => {
		expect(consume && showsRestockedMark(consume, true)).toBe(false)
		expect(draft.rows[1] && showsRestockedMark(draft.rows[1], true)).toBe(false)
		const removed = run(draft, { type: 'include', rowId: 'r1', included: false }).rows[0]
		expect(removed && showsRestockedMark(removed, true)).toBe(false)
	})
})

describe('applyBlocker', () => {
	const draft = draftFromProposal(proposalOf(mockSentence), categories)

	it('is clear for the mock sentence', () => {
		expect(applyBlocker(draft)).toBeNull()
	})

	it('blocks when nothing is included', () => {
		const none = draftFromProposal(proposalOf([]), categories)
		expect(applyBlocker(none)).toBe('nothing')
	})

	it('blocks a blank name only when an included row uses the new item', () => {
		const blank = run(draft, { type: 'editNew', key: 'n1', patch: { name: '  ' } })
		expect(applyBlocker(blank)).toBe('blankName')
		const unused = run(blank, { type: 'include', rowId: 'r2', included: false }, { type: 'include', rowId: 'r5', included: false })
		expect(applyBlocker(unused)).toBeNull()
	})
})

describe('formatYen', () => {
	it('shows two decimals under one yen and whole yen above', () => {
		expect(formatYen(0)).toBe('¥0.00')
		expect(formatYen(123_456)).toBe('¥0.12')
		expect(formatYen(1_500_000)).toBe('¥2')
		expect(formatYen(1_234_000_000)).toBe('¥1,234')
	})
})
