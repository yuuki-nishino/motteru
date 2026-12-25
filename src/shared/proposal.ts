import { z } from 'zod'
import { itemNameSchema, MAX_STOCK_QUANTITY } from './api'
import { localDateSchema } from './ids'

const quantitySchema = z.number().int().min(1).max(MAX_STOCK_QUANTITY)

export const itemRefSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('existing'), itemId: z.string().trim().min(1) }),
	z.object({ kind: z.literal('new'), name: itemNameSchema, categoryName: z.string().trim().min(1) }),
])
export type ItemRef = z.infer<typeof itemRefSchema>

export const consumeAmountSchema = z.union([
	z.strictObject({ quantity: quantitySchema }),
	z.strictObject({ all: z.literal(true) }),
])
export type ConsumeAmount = z.infer<typeof consumeAmountSchema>

export const operationSchema = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('restock'),
		item: itemRefSchema,
		quantity: quantitySchema,
		expiresOn: localDateSchema.nullable(),
	}),
	z.object({ kind: z.literal('consume'), item: itemRefSchema, amount: consumeAmountSchema }),
	z.object({ kind: z.literal('addToList'), item: itemRefSchema, quantity: quantitySchema.nullable() }),
])
export type Operation = z.infer<typeof operationSchema>

export const textProposalSchema = z.object({ operations: z.array(operationSchema) })
export type TextProposal = z.infer<typeof textProposalSchema>

// 期限と購入日は、書かれていなければ null として読む。評価の採点は品目と個数だけを見る。
export const receiptLineSchema = z.object({
	receiptName: z.string(),
	item: itemRefSchema,
	quantity: quantitySchema,
	expiresOn: localDateSchema.nullable().default(null),
})
export type ReceiptLine = z.infer<typeof receiptLineSchema>

export const receiptProposalSchema = z.object({
	purchasedOn: localDateSchema.nullable().default(null),
	lines: z.array(receiptLineSchema),
})
export type ReceiptProposal = z.infer<typeof receiptProposalSchema>

export type Outcome<T> = { kind: 'ok'; value: T } | { kind: 'unparseable'; reason: string }

// 各 `{` を始点にして、対応する `}` までの区間を順に返す。JSON の文字列の中の波括弧は数えない。
function* objectSpans(raw: string): Generator<string> {
	for (let start = raw.indexOf('{'); start !== -1; start = raw.indexOf('{', start + 1)) {
		let depth = 0
		let inString = false
		for (let i = start; i < raw.length; i += 1) {
			const ch = raw[i]
			if (inString) {
				if (ch === '\\') i += 1
				else if (ch === '"') inString = false
			} else if (ch === '"') inString = true
			else if (ch === '{') depth += 1
			else if (ch === '}') {
				depth -= 1
				if (depth === 0) {
					yield raw.slice(start, i + 1)
					break
				}
			}
		}
	}
}

// 前後に文章があっても、スキーマに合う最初のオブジェクトを取る。
export function parseJsonObject<T>(raw: string, schema: z.ZodType<T>): Outcome<T> {
	for (const span of objectSpans(raw)) {
		let data: unknown
		try {
			data = JSON.parse(span)
		} catch {
			continue
		}
		const result = schema.safeParse(data)
		if (result.success) return { kind: 'ok', value: result.data }
	}
	return { kind: 'unparseable', reason: '案のスキーマに合う JSON のオブジェクトがない' }
}

export const expiryAnswerSchema = z.object({ expiresOn: localDateSchema.nullable() })

export const parseProposal = (raw: string): Outcome<TextProposal> => parseJsonObject(raw, textProposalSchema)

export const parseReceiptProposal = (raw: string): Outcome<ReceiptProposal> => parseJsonObject(raw, receiptProposalSchema)
