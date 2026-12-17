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

export const receiptLineSchema = z.object({
	receiptName: z.string(),
	item: itemRefSchema,
	quantity: quantitySchema,
})
export type ReceiptLine = z.infer<typeof receiptLineSchema>

export const receiptProposalSchema = z.object({ lines: z.array(receiptLineSchema) })
export type ReceiptProposal = z.infer<typeof receiptProposalSchema>
