import { z } from 'zod'
import { itemNameSchema, requestIdSchema, stockErrorSchema, stockQuantitySchema } from './api'
import { categoryIdSchema, itemIdSchema, localDateSchema } from './ids'
import { operationSchema } from './proposal'

export const MAX_PROPOSAL_TEXT = 500
export const MAX_APPLY_OPERATIONS = 100

export const textProposalRequestSchema = z.object({ text: z.string().trim().min(1).max(MAX_PROPOSAL_TEXT) })
export type TextProposalRequest = z.input<typeof textProposalRequestSchema>

export const proposalItemSchema = z.object({
	id: itemIdSchema,
	name: z.string(),
	quantity: z.number().int().min(0),
	minQuantity: z.number().int().min(1).nullable(),
	usualStoreName: z.string().nullable(),
	onList: z.boolean(),
	boughtRecently: z.boolean(), // 買い物リストで BOUGHT_VISIBLE_HOURS 以内に bought になった項目がある。確認画面の「補充済み」
})
export type ProposalItemDto = z.infer<typeof proposalItemSchema>

export const proposalResponseSchema = z.object({
	operations: z.array(operationSchema),
	items: z.array(proposalItemSchema),
})
export type ProposalResponse = z.infer<typeof proposalResponseSchema>

// POST /api/proposals/receipt の本文は JPEG のバイト列（content-type: image/jpeg）。operations は restock だけ。
export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024
export const receiptProposalResponseSchema = proposalResponseSchema.extend({
	purchasedOn: localDateSchema.nullable(), // レシートに印字された日付。読めない、または今日より後なら null
})
export type ReceiptProposalResponse = z.infer<typeof receiptProposalResponseSchema>

export const proposalErrorSchema = z.object({ error: z.literal('unparseable') })

const newKeySchema = z.string().min(1).max(40)

export const applyItemRefSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('existing'), itemId: itemIdSchema }),
	z.object({ kind: z.literal('new'), key: newKeySchema }),
])
export type ApplyItemRef = z.infer<typeof applyItemRefSchema>

export const applyOperationSchema = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('restock'),
		item: applyItemRefSchema,
		quantity: stockQuantitySchema,
		expiresOn: localDateSchema.nullable(),
	}),
	z.object({
		kind: z.literal('consume'),
		itemId: itemIdSchema,
		amount: z.union([z.strictObject({ quantity: stockQuantitySchema }), z.strictObject({ all: z.literal(true) })]),
	}),
	z.object({ kind: z.literal('addToList'), item: applyItemRefSchema, quantity: stockQuantitySchema.nullable() }),
])
export type ApplyOperation = z.infer<typeof applyOperationSchema>

export const applyNewItemSchema = z.object({ key: newKeySchema, name: itemNameSchema, categoryId: categoryIdSchema })
export type ApplyNewItem = z.infer<typeof applyNewItemSchema>

const applyBody = {
	requestId: requestIdSchema,
	newItems: z.array(applyNewItemSchema).max(MAX_APPLY_OPERATIONS),
	operations: z.array(applyOperationSchema).min(1).max(MAX_APPLY_OPERATIONS),
}

// 補充のロットの購入日。文章は反映した日、レシートは印字の日付（null なら反映した日）。今日より後は 400。
export const applyProposalRequestSchema = z
	.discriminatedUnion('source', [
		z.object({ ...applyBody, source: z.literal('text') }),
		z.object({ ...applyBody, source: z.literal('receipt'), purchasedOn: localDateSchema.nullable() }),
	])
	.refine((r) => new Set(r.newItems.map((n) => n.key)).size === r.newItems.length, { message: 'duplicate new item key' })
	.refine(
		(r) => {
			const keys = new Set(r.newItems.map((n) => n.key))
			return r.operations.every((op) => op.kind === 'consume' || op.item.kind === 'existing' || keys.has(op.item.key))
		},
		{ message: 'operation names an unknown new item key' },
	)
export type ApplyProposalRequest = z.input<typeof applyProposalRequestSchema>

export const applyProposalErrorSchema = stockErrorSchema

export const aiUsageResponseSchema = z.object({ calls: z.number().int().min(0), costMicroYen: z.number().int().min(0) })
export type AiUsageResponse = z.infer<typeof aiUsageResponseSchema>
