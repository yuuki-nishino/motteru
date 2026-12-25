import { describe, expect, it } from 'vitest'
import {
	callCostUsd,
	expiryRate,
	monthlyCostUsd,
	nameAccuracy,
	operationAccuracy,
	percentile95,
	receiptPrecision,
	receiptRecall,
	scoreExpiry,
	receiptDateAccuracy,
	scoreReceipt,
	scoreText,
	spread,
	TEXT_CALLS_PER_MONTH,
} from '../eval/score'
import { estimateExpiry } from '../eval/expiry-table'
import type { LocalDate } from '../src/shared/ids'
import { type Operation, operationSchema, parseProposal, receiptProposalSchema, textProposalSchema } from '../src/shared/proposal'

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

	it('the purchase date counts only where the case names one, and a misread or missing date is wrong', () => {
		const day = '2026-12-23' as LocalDate
		const read = scoreReceipt(wanted, JSON.stringify({ purchasedOn: day, lines: [] }), day)
		const misread = scoreReceipt(wanted, JSON.stringify({ purchasedOn: '2026-12-28', lines: [] }), day)
		const missing = scoreReceipt(wanted, respondLines([]), day)
		const unscored = scoreReceipt(wanted, JSON.stringify({ purchasedOn: day, lines: [] }))
		expect(receiptDateAccuracy([read, misread, missing, unscored])).toBeCloseTo(1 / 3)
		expect(receiptDateAccuracy([unscored])).toBeNull()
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
		['new with a blank name', { kind: 'addToList', item: { kind: 'new', name: '   ', categoryName: '日用品' }, quantity: null }],
		['new with a 61 character name', { kind: 'addToList', item: { kind: 'new', name: 'あ'.repeat(61), categoryName: '日用品' }, quantity: null }],
		['new with a blank categoryName', { kind: 'addToList', item: { kind: 'new', name: 'ティッシュ', categoryName: ' ' }, quantity: null }],
		['new with an empty categoryName', { kind: 'addToList', item: { kind: 'new', name: 'ティッシュ', categoryName: '' }, quantity: null }],
		['existing with a blank itemId', { kind: 'addToList', item: { kind: 'existing', itemId: ' ' }, quantity: null }],
		['consume amount with both fields', { kind: 'consume', item: milkRef, amount: { quantity: 1, all: true } }],
		['consume amount all false', { kind: 'consume', item: milkRef, amount: { all: false } }],
		['consume without amount', { kind: 'consume', item: milkRef }],
	])('rejects an operation with %s', (_label, operation) => {
		expect(operationSchema.safeParse(operation).success).toBe(false)
	})

	it('accepts a new name of exactly 60 characters, like the item form', () => {
		const item = { kind: 'new', name: 'あ'.repeat(60), categoryName: '日用品' }
		expect(operationSchema.safeParse({ kind: 'addToList', item, quantity: null }).success).toBe(true)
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

describe('parseProposal', () => {
	const json = respond(perfect)
	const parse = (raw: string) => parseProposal(raw).kind

	it.each([
		['bare JSON', json],
		['a fenced code block', `\`\`\`json\n${json}\n\`\`\``],
		['prose with braces before the object', `Here is the {proposal}:\n${json}`],
		['prose with braces after the object', `${json}\n(補足: {all:true} で表した)`],
		['braces inside a JSON string', respond([{ kind: 'addToList', item: { kind: 'new', name: 'a}b{', categoryName: '日用品' }, quantity: null }])],
		['a brace in a string with an escaped quote', respond([{ kind: 'addToList', item: { kind: 'new', name: 'a"}b', categoryName: '日用品' }, quantity: null }])],
		['a leading object that is not the proposal', `{"note": "x"}\n${json}`],
	])('finds the proposal in %s', (_label, raw) => {
		expect(parse(raw)).toBe('ok')
	})

	it.each([
		['prose only', 'すみません、できません'],
		['prose with braces only', '{proposal} は作れない {all:true}'],
		['an object that does not match the schema', '{"operations": "none"}'],
		['an unclosed object', json.slice(0, -1)],
		['an empty answer', ''],
	])('stays unparseable for %s', (_label, raw) => {
		expect(parse(raw)).toBe('unparseable')
	})
})
