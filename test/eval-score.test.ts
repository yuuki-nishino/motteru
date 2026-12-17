import { describe, expect, it } from 'vitest'
import {
	callCostUsd,
	expiryRate,
	monthlyCostUsd,
	nameAccuracy,
	needsFallback,
	operationAccuracy,
	percentile95,
	receiptPrecision,
	receiptRecall,
	scoreExpiry,
	scoreReceipt,
	scoreText,
	spread,
	TEXT_CALLS_PER_MONTH,
} from '../eval/score'
import { estimateExpiry } from '../eval/expiry-table'
import type { LocalDate } from '../src/shared/ids'
import type { Operation } from '../src/shared/proposal'
import { operationSchema, receiptProposalSchema, textProposalSchema } from '../src/shared/proposal'

const milk = { kind: 'existing', itemId: 'milk' } as const
const egg = { kind: 'existing', itemId: 'egg' } as const
const soy = { kind: 'existing', itemId: 'soy' } as const
const date = (s: string) => s as LocalDate

const expected: Operation[] = [
	{ kind: 'restock', item: milk, quantity: 2, expiresOn: date('2026-12-24') },
	{ kind: 'consume', item: soy, amount: { all: true } },
	{ kind: 'addToList', item: egg, quantity: null },
]

const respond = (operations: unknown[]) => JSON.stringify({ operations })

const accuracyOf = (operations: unknown[]) => operationAccuracy([scoreText(expected, respond(operations))])
const nameOf = (operations: unknown[]) => nameAccuracy([scoreText(expected, respond(operations))])

const perfect = [
	{ kind: 'restock', item: milk, quantity: 2, expiresOn: '2026-12-24' },
	{ kind: 'consume', item: soy, amount: { all: true } },
	{ kind: 'addToList', item: egg, quantity: null },
]

describe('text scoring', () => {
	it('a perfect proposal scores 1 on both measures', () => {
		expect(accuracyOf(perfect)).toBe(1)
		expect(nameOf(perfect)).toBe(1)
	})

	it('ignores expiresOn and the order of operations', () => {
		const reordered = [
			{ ...perfect[2] },
			{ kind: 'restock', item: milk, quantity: 2, expiresOn: null },
			{ ...perfect[1] },
		]
		expect(accuracyOf(reordered)).toBe(1)
	})

	it('name matching does not depend on the order of same-kind operations', () => {
		const twoRestocks: Operation[] = [
			{ kind: 'restock', item: milk, quantity: 2, expiresOn: null },
			{ kind: 'restock', item: egg, quantity: 1, expiresOn: null },
		]
		const swapped = JSON.stringify({ operations: [...twoRestocks].reverse() })
		expect(nameAccuracy([scoreText(twoRestocks, swapped)])).toBe(1)
	})

	it('a wrong kind loses the operation, and the item still counts as matched by kind order', () => {
		const wrongKind = [perfect[0], { kind: 'restock', item: soy, quantity: 1, expiresOn: null }, perfect[2]]
		expect(accuracyOf(wrongKind)).toBeCloseTo(2 / 4)
		expect(nameOf(wrongKind)).toBeCloseTo(2 / 3)
	})

	it('a wrong itemId loses the operation and the name match', () => {
		const wrongItem = [{ ...perfect[0], item: egg }, perfect[1], perfect[2]]
		expect(accuracyOf(wrongItem)).toBeCloseTo(2 / 4)
		expect(nameOf(wrongItem)).toBeCloseTo(2 / 3)
	})

	it('a wrong quantity loses the operation but keeps the name match', () => {
		const wrongQuantity = [{ ...perfect[0], quantity: 3 }, perfect[1], perfect[2]]
		expect(accuracyOf(wrongQuantity)).toBeCloseTo(2 / 4)
		expect(nameOf(wrongQuantity)).toBe(1)
	})

	it('consume with a number does not match consume all', () => {
		const wrongAmount = [perfect[0], { kind: 'consume', item: soy, amount: { quantity: 1 } }, perfect[2]]
		expect(accuracyOf(wrongAmount)).toBeCloseTo(2 / 4)
	})

	it('addToList with a quantity does not match addToList with null', () => {
		const wrongList = [perfect[0], perfect[1], { kind: 'addToList', item: egg, quantity: 1 }]
		expect(accuracyOf(wrongList)).toBeCloseTo(2 / 4)
	})

	it('existing versus new is a name-matching miss in both directions', () => {
		const asNew = [{ ...perfect[0], item: { kind: 'new', name: '牛乳', categoryName: '生鮮食品' } }, perfect[1], perfect[2]]
		expect(accuracyOf(asNew)).toBeCloseTo(2 / 4)
		expect(nameOf(asNew)).toBeCloseTo(2 / 3)

		const wantNew: Operation[] = [{ kind: 'addToList', item: { kind: 'new', name: 'ティッシュ', categoryName: '日用品' }, quantity: null }]
		const asExisting = respond([{ kind: 'addToList', item: milk, quantity: null }])
		expect(nameAccuracy([scoreText(wantNew, asExisting)])).toBe(0)
	})

	it('two new items match whatever their names are', () => {
		const wantNew: Operation[] = [{ kind: 'addToList', item: { kind: 'new', name: 'ティッシュ', categoryName: '日用品' }, quantity: null }]
		const gotNew = respond([{ kind: 'addToList', item: { kind: 'new', name: 'ちりがみ', categoryName: '日用品' }, quantity: null }])
		expect(operationAccuracy([scoreText(wantNew, gotNew)])).toBe(1)
	})

	it('an extra operation lowers accuracy but not name matching', () => {
		const extra = [...perfect, { kind: 'consume', item: milk, amount: { quantity: 1 } }]
		expect(accuracyOf(extra)).toBeCloseTo(3 / 4)
		expect(nameOf(extra)).toBe(1)
	})

	it('a missing operation lowers both measures', () => {
		const missing = [perfect[0], perfect[1]]
		expect(accuracyOf(missing)).toBeCloseTo(2 / 3)
		expect(nameOf(missing)).toBeCloseTo(2 / 3)
	})

	it('the same operation predicted twice matches only once', () => {
		const twice = [perfect[0], perfect[0], perfect[1], perfect[2]]
		expect(accuracyOf(twice)).toBeCloseTo(3 / 4)
	})

	it.each([
		['prose without JSON', 'すみません、わかりません'],
		['broken JSON', '{"operations": ['],
		['wrong schema', '{"operations":[{"kind":"restock","item":{"kind":"existing","itemId":"milk"},"quantity":0,"expiresOn":null}]}'],
		['empty string', ''],
	])('an unparseable response (%s) is all wrong', (_label, raw) => {
		const score = scoreText(expected, raw)
		expect(score.parsed).toBe(false)
		expect(operationAccuracy([score])).toBe(0)
		expect(nameAccuracy([score])).toBe(0)
	})

	it('an unparseable response to a case with no operations still counts as a miss', () => {
		expect(operationAccuracy([scoreText([], 'no json')])).toBe(0)
	})

	it('reads JSON wrapped in a code fence', () => {
		expect(accuracyOf(perfect)).toBe(1)
		const fenced = `\`\`\`json\n${respond(perfect)}\n\`\`\``
		expect(operationAccuracy([scoreText(expected, fenced)])).toBe(1)
	})

	it('pools the counts across cases instead of averaging ratios', () => {
		const good = scoreText(expected, respond(perfect))
		const bad = scoreText(expected.slice(0, 1), respond([]))
		expect(operationAccuracy([good, bad])).toBeCloseTo(3 / 4)
	})
})

describe('receipt scoring', () => {
	const wanted = [
		{ item: milk, quantity: 1 },
		{ item: egg, quantity: 2 },
	]
	const line = (item: unknown, quantity: number) => ({ receiptName: 'x', item, quantity })
	const respondLines = (lines: unknown[]) => JSON.stringify({ lines })

	it('a perfect read has recall and precision 1', () => {
		const score = scoreReceipt(wanted, respondLines([line(milk, 1), line(egg, 2)]))
		expect(receiptRecall([score])).toBe(1)
		expect(receiptPrecision([score])).toBe(1)
	})

	it('a duplicated line costs precision, not recall', () => {
		const score = scoreReceipt(wanted, respondLines([line(milk, 1), line(milk, 1), line(egg, 2)]))
		expect(receiptRecall([score])).toBe(1)
		expect(receiptPrecision([score])).toBeCloseTo(2 / 3)
	})

	it('a wrong quantity costs both', () => {
		const score = scoreReceipt(wanted, respondLines([line(milk, 1), line(egg, 3)]))
		expect(receiptRecall([score])).toBeCloseTo(1 / 2)
		expect(receiptPrecision([score])).toBeCloseTo(1 / 2)
		expect(nameAccuracy([score])).toBe(1)
	})

	it('a missed line costs recall only', () => {
		const score = scoreReceipt(wanted, respondLines([line(milk, 1)]))
		expect(receiptRecall([score])).toBeCloseTo(1 / 2)
		expect(receiptPrecision([score])).toBe(1)
	})

	it('a wrong item costs name matching', () => {
		const score = scoreReceipt(wanted, respondLines([line(soy, 1), line(egg, 2)]))
		expect(nameAccuracy([score])).toBeCloseTo(1 / 2)
	})

	it('name matching does not depend on the order of receipt lines', () => {
		const swapped = scoreReceipt(wanted, respondLines([line(egg, 2), line(milk, 1)]))
		expect(nameAccuracy([swapped])).toBe(1)
	})

	it('an unparseable response has recall 0 and precision 0', () => {
		const score = scoreReceipt(wanted, 'レシートが読めません')
		expect(receiptRecall([score])).toBe(0)
		expect(receiptPrecision([score])).toBe(0)
	})
})

describe('expiry scoring', () => {
	const answer = (expiresOn: string | null) => JSON.stringify({ expiresOn })
	const expectedOn = date('2026-12-24')

	it('2 days off is within tolerance, 3 days off is not, in both directions', () => {
		expect(scoreExpiry(expectedOn, answer('2026-12-26')).correct).toBe(true)
		expect(scoreExpiry(expectedOn, answer('2026-12-22')).correct).toBe(true)
		expect(scoreExpiry(expectedOn, answer('2026-12-27')).correct).toBe(false)
		expect(scoreExpiry(expectedOn, answer('2026-12-21')).correct).toBe(false)
	})

	it('null matches only null', () => {
		expect(scoreExpiry(null, answer(null)).correct).toBe(true)
		expect(scoreExpiry(null, answer('2026-12-24')).correct).toBe(false)
		expect(scoreExpiry(expectedOn, answer(null)).correct).toBe(false)
	})

	it('an unparseable answer is wrong', () => {
		const score = scoreExpiry(expectedOn, '来週くらい')
		expect(score).toEqual({ parsed: false, correct: false })
	})

	it('computes the share of correct answers', () => {
		const scores = [
			scoreExpiry(expectedOn, answer('2026-12-24')),
			scoreExpiry(expectedOn, answer('2026-12-27')),
		]
		expect(expiryRate(scores)).toBe(0.5)
	})
})

describe('expiry table', () => {
	it('uses the name before the category', () => {
		expect(estimateExpiry({ name: '牛乳', categoryName: '生鮮食品' }, date('2026-12-17'))).toBe('2026-12-24')
	})

	it('falls back to the category, and gives null for items that do not expire', () => {
		expect(estimateExpiry({ name: 'ナタデココ', categoryName: 'その他食材' }, date('2026-12-17'))).toBe('2027-03-17')
		expect(estimateExpiry({ name: '食器用洗剤', categoryName: '日用品' }, date('2026-12-17'))).toBeNull()
	})
})

describe('latency, cost and spread', () => {
	it('p95 uses the nearest rank', () => {
		const values = Array.from({ length: 20 }, (_, i) => (i + 1) * 100)
		expect(percentile95(values)).toBe(1900)
		expect(percentile95([5])).toBe(5)
		expect(percentile95([])).toBeNull()
	})

	it('cost is tokens times the per-million price', () => {
		expect(callCostUsd({ usdPerMTokIn: 2, usdPerMTokOut: 10 }, 1000, 500)).toBeCloseTo(0.007)
	})

	it('the monthly estimate is 300 text calls plus 13 receipt calls', () => {
		expect(TEXT_CALLS_PER_MONTH).toBe(300)
		expect(monthlyCostUsd(0.001, 0.01)).toBeCloseTo(300 * 0.001 + 13 * 0.01)
	})

	it('spread is the gap between the best and the worst run', () => {
		expect(spread([0.8, 0.9, 0.85])).toBeCloseTo(0.1)
		expect(spread([])).toBeNull()
	})
})

describe('proposal schema', () => {
	const milkRef = { kind: 'existing', itemId: 'milk' }

	it('accepts a well-formed proposal', () => {
		const parsed = textProposalSchema.safeParse({
			operations: [
				{ kind: 'restock', item: milkRef, quantity: 2, expiresOn: '2026-12-24' },
				{ kind: 'consume', item: milkRef, amount: { all: true } },
				{ kind: 'consume', item: milkRef, amount: { quantity: 1 } },
				{ kind: 'addToList', item: { kind: 'new', name: 'ティッシュ', categoryName: '日用品' }, quantity: null },
			],
		})
		expect(parsed.success).toBe(true)
	})

	it.each([
		['unknown operation kind', { kind: 'throwAway', item: milkRef }],
		['quantity 0', { kind: 'restock', item: milkRef, quantity: 0, expiresOn: null }],
		['quantity 1000', { kind: 'restock', item: milkRef, quantity: 1000, expiresOn: null }],
		['fractional quantity', { kind: 'restock', item: milkRef, quantity: 1.5, expiresOn: null }],
		['quantity as a string', { kind: 'restock', item: milkRef, quantity: '2', expiresOn: null }],
		['expiresOn not a date', { kind: 'restock', item: milkRef, quantity: 1, expiresOn: '来週' }],
		['expiresOn missing', { kind: 'restock', item: milkRef, quantity: 1 }],
		['existing without itemId', { kind: 'addToList', item: { kind: 'existing' }, quantity: null }],
		['new with an empty name', { kind: 'addToList', item: { kind: 'new', name: '', categoryName: '日用品' }, quantity: null }],
		['new with a 31 character name', { kind: 'addToList', item: { kind: 'new', name: 'あ'.repeat(31), categoryName: '日用品' }, quantity: null }],
		['consume amount with both fields', { kind: 'consume', item: milkRef, amount: { quantity: 1, all: true } }],
		['consume amount all false', { kind: 'consume', item: milkRef, amount: { all: false } }],
		['consume without amount', { kind: 'consume', item: milkRef }],
	])('rejects an operation with %s', (_label, operation) => {
		expect(operationSchema.safeParse(operation).success).toBe(false)
	})

	it('rejects a proposal without operations', () => {
		expect(textProposalSchema.safeParse({}).success).toBe(false)
		expect(textProposalSchema.safeParse({ operations: 'none' }).success).toBe(false)
	})

	it('rejects a receipt line without a quantity', () => {
		expect(receiptProposalSchema.safeParse({ lines: [{ receiptName: '牛乳', item: milkRef }] }).success).toBe(false)
		expect(receiptProposalSchema.safeParse({ lines: [{ receiptName: '牛乳', item: milkRef, quantity: 1 }] }).success).toBe(true)
	})
})

describe('fallback trigger', () => {
	const known = new Set(['milk', 'egg'])
	const text = (item: unknown) => JSON.stringify({ operations: [{ kind: 'addToList', item, quantity: null }] })
	const receipt = (item: unknown) => JSON.stringify({ lines: [{ receiptName: '牛乳', item, quantity: 1 }] })

	it('does not fall back on a parseable answer whose item ids are all in the master', () => {
		expect(needsFallback('text', text(milk), known)).toBe(false)
		expect(needsFallback('receipt', receipt(egg), known)).toBe(false)
		expect(needsFallback('expiry', '{"expiresOn": "2026-12-24"}', known)).toBe(false)
		expect(needsFallback('expiry', '{"expiresOn": null}', known)).toBe(false)
	})

	it('falls back on an answer that does not parse against the suite schema', () => {
		expect(needsFallback('text', 'すみません、できません', known)).toBe(true)
		expect(needsFallback('text', '{"operations": "none"}', known)).toBe(true)
		expect(needsFallback('receipt', respond([]), known)).toBe(true)
		expect(needsFallback('expiry', '{"expiresOn": "来週"}', known)).toBe(true)
	})

	it('falls back on an empty answer, which is what a failed call leaves', () => {
		expect(needsFallback('text', '', known)).toBe(true)
		expect(needsFallback('expiry', '', known)).toBe(true)
	})

	it('falls back when an existing ref names an itemId that is not in the master', () => {
		const tissue = { kind: 'existing', itemId: 'tissue' }
		expect(needsFallback('text', text(tissue), known)).toBe(true)
		expect(needsFallback('receipt', receipt(tissue), known)).toBe(true)
		expect(needsFallback('text', respond([{ kind: 'addToList', item: milk, quantity: null }, { kind: 'addToList', item: tissue, quantity: null }]), known)).toBe(true)
	})

	it('never falls back because of a new ref', () => {
		const broccoli = { kind: 'new', name: 'ブロッコリー', categoryName: '生鮮食品' }
		expect(needsFallback('text', text(broccoli), known)).toBe(false)
		expect(needsFallback('receipt', receipt(broccoli), known)).toBe(false)
	})

	it('reads an answer wrapped in a code block like the scorer does', () => {
		expect(needsFallback('text', '```json\n' + text(milk) + '\n```', known)).toBe(false)
	})
})
