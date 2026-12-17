import { z } from 'zod'
import type { LocalDate } from '../src/shared/ids'
import { localDateSchema } from '../src/shared/ids'
import {
	type ItemRef,
	type Operation,
	type ReceiptLine,
	receiptProposalSchema,
	textProposalSchema,
} from '../src/shared/proposal'
import { daysLeft } from '../src/shared/stock'

// このファイルは純粋に保つ。node の import を足さない（tsconfig.worker.json でも型検査される）。

export const EXPIRY_TOLERANCE_DAYS = 2

export const JPY_PER_USD = 155
export const TEXT_INPUTS_PER_DAY = 10
export const DAYS_PER_MONTH = 30
export const RECEIPTS_PER_WEEK = 3
export const WEEKS_PER_MONTH = 52 / 12
export const TEXT_CALLS_PER_MONTH = TEXT_INPUTS_PER_DAY * DAYS_PER_MONTH
export const RECEIPT_CALLS_PER_MONTH = RECEIPTS_PER_WEEK * WEEKS_PER_MONTH

export type Outcome<T> = { kind: 'ok'; value: T } | { kind: 'unparseable'; reason: string }

const extractJson = (raw: string): string | null => {
	const start = raw.indexOf('{')
	const end = raw.lastIndexOf('}')
	return start === -1 || end < start ? null : raw.slice(start, end + 1)
}

export function parseOutcome<T>(raw: string, schema: z.ZodType<T>): Outcome<T> {
	const json = extractJson(raw)
	if (json === null) return { kind: 'unparseable', reason: 'JSON のオブジェクトがない' }
	let data: unknown
	try {
		data = JSON.parse(json)
	} catch {
		return { kind: 'unparseable', reason: 'JSON として読めない' }
	}
	const result = schema.safeParse(data)
	if (!result.success) return { kind: 'unparseable', reason: '案のスキーマに合わない' }
	return { kind: 'ok', value: result.data }
}

const ratio = (numerator: number, denominator: number): number | null =>
	denominator === 0 ? null : numerator / denominator

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0)

const sameRef = (a: ItemRef, b: ItemRef): boolean =>
	a.kind === 'new' ? b.kind === 'new' : b.kind === 'existing' && a.itemId === b.itemId

const sameAmount = (a: { quantity: number } | { all: true }, b: { quantity: number } | { all: true }): boolean =>
	'all' in a ? 'all' in b : 'quantity' in b && a.quantity === b.quantity

function sameOperation(a: Operation, b: Operation): boolean {
	if (a.kind !== b.kind || !sameRef(a.item, b.item)) return false
	switch (a.kind) {
		case 'restock':
			return b.kind === 'restock' && a.quantity === b.quantity
		case 'consume':
			return b.kind === 'consume' && sameAmount(a.amount, b.amount)
		case 'addToList':
			return b.kind === 'addToList' && a.quantity === b.quantity
	}
}

// 期待の順に、まだ使っていない最初の同じ予測と組にする。
function countMatches<T>(expected: readonly T[], predicted: readonly T[], same: (a: T, b: T) => boolean): number {
	const used = new Set<number>()
	let matched = 0
	for (const want of expected) {
		const index = predicted.findIndex((got, i) => !used.has(i) && same(want, got))
		if (index === -1) continue
		used.add(index)
		matched += 1
	}
	return matched
}

export type TextScore = {
	parsed: boolean
	expected: number
	predicted: number
	matched: number
	union: number
	nameCorrect: number
	nameTotal: number
}

// 種類ごとに、期待の操作を、同じ品目を指すまだ使っていない予測と組にする。順番には左右されない。
const nameCorrectByKind = (expected: readonly Operation[], predicted: readonly Operation[]): number =>
	sum(
		(['restock', 'consume', 'addToList'] as const).map((kind) =>
			countMatches(
				expected.filter((op) => op.kind === kind),
				predicted.filter((op) => op.kind === kind),
				(a, b) => sameRef(a.item, b.item),
			),
		),
	)

export function scoreText(expected: readonly Operation[], raw: string): TextScore {
	const outcome = parseOutcome(raw, textProposalSchema)
	if (outcome.kind === 'unparseable') {
		return {
			parsed: false,
			expected: expected.length,
			predicted: 0,
			matched: 0,
			union: Math.max(expected.length, 1),
			nameCorrect: 0,
			nameTotal: expected.length,
		}
	}
	const predicted = outcome.value.operations
	const matched = countMatches(expected, predicted, sameOperation)
	return {
		parsed: true,
		expected: expected.length,
		predicted: predicted.length,
		matched,
		union: expected.length + predicted.length - matched,
		nameCorrect: nameCorrectByKind(expected, predicted),
		nameTotal: expected.length,
	}
}

export const operationAccuracy = (scores: readonly TextScore[]): number | null =>
	ratio(sum(scores.map((s) => s.matched)), sum(scores.map((s) => s.union)))

export type ExpectedReceiptLine = Pick<ReceiptLine, 'item' | 'quantity'>

export type ReceiptScore = {
	parsed: boolean
	expected: number
	predicted: number
	matched: number
	precisionBase: number
	nameCorrect: number
	nameTotal: number
}

const sameReceiptLine = (a: ExpectedReceiptLine, b: ExpectedReceiptLine): boolean =>
	sameRef(a.item, b.item) && a.quantity === b.quantity

export function scoreReceipt(expected: readonly ExpectedReceiptLine[], raw: string): ReceiptScore {
	const outcome = parseOutcome(raw, receiptProposalSchema)
	if (outcome.kind === 'unparseable') {
		return {
			parsed: false,
			expected: expected.length,
			predicted: 0,
			matched: 0,
			precisionBase: Math.max(expected.length, 1),
			nameCorrect: 0,
			nameTotal: expected.length,
		}
	}
	const predicted = outcome.value.lines
	return {
		parsed: true,
		expected: expected.length,
		predicted: predicted.length,
		matched: countMatches(expected, predicted, sameReceiptLine),
		precisionBase: predicted.length,
		nameCorrect: countMatches(expected, predicted, (a, b) => sameRef(a.item, b.item)),
		nameTotal: expected.length,
	}
}

export const receiptRecall = (scores: readonly ReceiptScore[]): number | null =>
	ratio(sum(scores.map((s) => s.matched)), sum(scores.map((s) => s.expected)))

export const receiptPrecision = (scores: readonly ReceiptScore[]): number | null =>
	ratio(sum(scores.map((s) => s.matched)), sum(scores.map((s) => s.precisionBase)))

export const nameAccuracy = (scores: readonly { nameCorrect: number; nameTotal: number }[]): number | null =>
	ratio(sum(scores.map((s) => s.nameCorrect)), sum(scores.map((s) => s.nameTotal)))

export type ExpiryScore = { parsed: boolean; correct: boolean }

export function scoreExpiryDate(expected: LocalDate | null, predicted: LocalDate | null): boolean {
	if (expected === null || predicted === null) return expected === predicted
	return Math.abs(daysLeft(predicted, expected)) <= EXPIRY_TOLERANCE_DAYS
}

const expiryAnswerSchema = z.object({ expiresOn: localDateSchema.nullable() })

export function scoreExpiry(expected: LocalDate | null, raw: string): ExpiryScore {
	const outcome = parseOutcome(raw, expiryAnswerSchema)
	if (outcome.kind === 'unparseable') return { parsed: false, correct: false }
	return { parsed: true, correct: scoreExpiryDate(expected, outcome.value.expiresOn) }
}

export const expiryRate = (scores: readonly { correct: boolean }[]): number | null =>
	ratio(scores.filter((s) => s.correct).length, scores.length)

export type FallbackSuite = 'text' | 'receipt' | 'expiry'

const refsOf = (suite: FallbackSuite, raw: string): readonly ItemRef[] | null => {
	switch (suite) {
		case 'text': {
			const outcome = parseOutcome(raw, textProposalSchema)
			return outcome.kind === 'ok' ? outcome.value.operations.map((op) => op.item) : null
		}
		case 'receipt': {
			const outcome = parseOutcome(raw, receiptProposalSchema)
			return outcome.kind === 'ok' ? outcome.value.lines.map((line) => line.item) : null
		}
		case 'expiry':
			return parseOutcome(raw, expiryAnswerSchema).kind === 'ok' ? [] : null
	}
}

// フォールバックのトリガー。応答がスキーマに合わない、または（文章とレシート）既存の品目の itemId が品目マスタにない。
// 呼び出しの失敗は raw が空文字なので、解析できない扱いになりフォールバックする。new の参照は見ない。
export function needsFallback(suite: FallbackSuite, raw: string, knownItemIds: ReadonlySet<string>): boolean {
	const refs = refsOf(suite, raw)
	if (refs === null) return true
	return refs.some((ref) => ref.kind === 'existing' && !knownItemIds.has(ref.itemId))
}

export const percentile95 = (values: readonly number[]): number | null => {
	if (values.length === 0) return null
	const sorted = [...values].sort((a, b) => a - b)
	return sorted[Math.ceil(0.95 * sorted.length) - 1] ?? null
}

export const mean = (values: readonly number[]): number | null =>
	values.length === 0 ? null : sum(values) / values.length

export const spread = (values: readonly number[]): number | null =>
	values.length === 0 ? null : Math.max(...values) - Math.min(...values)

export type Pricing = { usdPerMTokIn: number; usdPerMTokOut: number }

export const callCostUsd = (price: Pricing, inputTokens: number, outputTokens: number): number =>
	(inputTokens / 1e6) * price.usdPerMTokIn + (outputTokens / 1e6) * price.usdPerMTokOut

export const monthlyCostUsd = (textCallUsd: number, receiptCallUsd: number): number =>
	TEXT_CALLS_PER_MONTH * textCallUsd + RECEIPT_CALLS_PER_MONTH * receiptCallUsd
