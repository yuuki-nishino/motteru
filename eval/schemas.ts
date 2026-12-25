import { z } from 'zod'
import { localDateSchema } from '../src/shared/ids'
import { itemRefSchema, operationSchema } from '../src/shared/proposal'

export const masterItemSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	categoryName: z.string().min(1),
	kind: z.string().optional(),
})
export type MasterItem = z.infer<typeof masterItemSchema>
export const itemMasterSchema = z.array(masterItemSchema).min(1)

export const textCaseSchema = z.object({
	id: z.string().min(1),
	text: z.string().min(1),
	today: localDateSchema,
	expected: z.object({ operations: z.array(operationSchema) }),
})
export type TextCase = z.infer<typeof textCaseSchema>

export const expectedReceiptLineSchema = z.object({
	receiptName: z.string().optional(),
	item: itemRefSchema,
	quantity: z.number().int().min(1).max(999),
})

export const receiptCaseFileSchema = z.object({
	image: z.string().regex(/\.(jpe?g|png|heic)$/i),
	today: localDateSchema.optional(),
	purchasedOn: localDateSchema.optional(), // レシートに印字された日付。書けば採点する
	expected: z.array(expectedReceiptLineSchema),
})
export type ReceiptCaseFile = z.infer<typeof receiptCaseFileSchema>

export const expiryCaseSchema = z.object({
	itemName: z.string().min(1),
	categoryName: z.string().min(1),
	purchasedOn: localDateSchema,
	expectedExpiresOn: localDateSchema.nullable(),
})
export type ExpiryCase = z.infer<typeof expiryCaseSchema>
