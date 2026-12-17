import { z } from 'zod'
import {
	categoryIdSchema,
	householdIdSchema,
	instantSchema,
	invitationIdSchema,
	itemIdSchema,
	localDateSchema,
	lotIdSchema,
	shoppingListEntryIdSchema,
	storeIdSchema,
	userIdSchema,
} from './ids'

export const userSchema = z.object({
	id: userIdSchema,
	displayName: z.string(),
})
export type UserDto = z.infer<typeof userSchema>

export const householdSchema = z.object({
	id: householdIdSchema,
	name: z.string(),
	timeZone: z.literal('Asia/Tokyo'),
})
export type HouseholdDto = z.infer<typeof householdSchema>

export const categorySchema = z.object({
	id: categoryIdSchema,
	name: z.string(),
	sortOrder: z.number().int(),
})
export type CategoryDto = z.infer<typeof categorySchema>

export const storeSchema = z.object({
	id: storeIdSchema,
	name: z.string(),
	sortOrder: z.number().int(),
})
export type StoreDto = z.infer<typeof storeSchema>

export const listNameSchema = z.string().trim().min(1).max(30)
export const nameRequestSchema = z.object({ name: listNameSchema })

export const itemSchema = z.object({
	id: itemIdSchema,
	name: z.string(),
	unit: z.string(),
	categoryId: categoryIdSchema,
	usualStoreId: storeIdSchema.nullable(),
	minQuantity: z.number().int().min(1).nullable(),
})
export type ItemDto = z.infer<typeof itemSchema>

export const itemNameSchema = z.string().trim().min(1).max(60)

export const itemRequestSchema = z.object({
	name: itemNameSchema,
	unit: z.string().trim().min(1).max(10),
	categoryId: categoryIdSchema,
	usualStoreId: storeIdSchema.nullable(),
	minQuantity: z.number().int().min(1).max(999).nullable(),
})
export type ItemRequest = z.input<typeof itemRequestSchema>
export type ItemFields = z.infer<typeof itemRequestSchema>

export const itemStoreRequestSchema = z.object({ usualStoreId: storeIdSchema.nullable() })
export type ItemStoreRequest = z.infer<typeof itemStoreRequestSchema>

export const inventoryItemSchema = itemSchema.extend({
	quantity: z.number().int().min(0),
	nearestExpiresOn: localDateSchema.nullable(),
})
export type InventoryItemDto = z.infer<typeof inventoryItemSchema>

export const inventoryResponseSchema = z.object({
	items: z.array(inventoryItemSchema),
	categories: z.array(categorySchema),
	stores: z.array(storeSchema),
})
export type InventoryResponse = z.infer<typeof inventoryResponseSchema>

export const meResponseSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('needsHousehold'), user: userSchema }),
	z.object({ kind: z.literal('member'), user: userSchema, household: householdSchema }),
])
export type MeResponse = z.infer<typeof meResponseSchema>

export const householdNameSchema = z.string().trim().min(1).max(40)

export const createHouseholdRequestSchema = z.object({ name: householdNameSchema })

export const renameHouseholdRequestSchema = z.object({ name: householdNameSchema })

export const memberSchema = z.object({
	userId: userIdSchema,
	displayName: z.string(),
	role: z.enum(['owner', 'member']),
})
export type MemberDto = z.infer<typeof memberSchema>

export const pendingInvitationSchema = z.object({
	id: invitationIdSchema,
	expiresAt: instantSchema,
})
export type PendingInvitationDto = z.infer<typeof pendingInvitationSchema>

export const householdResponseSchema = z.object({
	household: householdSchema,
	categories: z.array(categorySchema),
	stores: z.array(storeSchema),
	members: z.array(memberSchema),
	invitations: z.array(pendingInvitationSchema),
})
export type HouseholdResponse = z.infer<typeof householdResponseSchema>

export const createInvitationResponseSchema = z.object({
	id: invitationIdSchema,
	url: z.string(),
	expiresAt: instantSchema,
})
export type CreateInvitationResponse = z.infer<typeof createInvitationResponseSchema>

export const invitationUnavailableReasonSchema = z.enum(['not_found', 'expired', 'used', 'revoked'])
export type InvitationUnavailableReason = z.infer<typeof invitationUnavailableReasonSchema>

export const acceptInvitationErrorSchema = z.discriminatedUnion('error', [
	z.object({ error: z.literal('already_member') }),
	z.object({ error: z.literal('invitation_unavailable'), reason: invitationUnavailableReasonSchema }),
])
export type AcceptInvitationError = z.infer<typeof acceptInvitationErrorSchema>

export const revokeInvitationErrorSchema = z.object({ error: z.literal('invitation_used') })

export const MAX_STOCK_QUANTITY = 999
export const MAX_CONSUME_LINES = 100

export const requestIdSchema = z.uuid()
export const stockQuantitySchema = z.number().int().min(1).max(MAX_STOCK_QUANTITY)

export const stockedItemSchema = z.object({ itemId: itemIdSchema, quantity: z.number().int().min(0) })
export type StockedItemDto = z.infer<typeof stockedItemSchema>

export const stockResponseSchema = z.object({ items: z.array(stockedItemSchema) })
export type StockResponse = z.infer<typeof stockResponseSchema>

export const restockRequestSchema = z.object({
	requestId: requestIdSchema,
	itemId: itemIdSchema,
	quantity: stockQuantitySchema,
	expiresOn: localDateSchema.nullable(),
	purchasedOn: localDateSchema.optional(),
})
export type RestockRequest = z.input<typeof restockRequestSchema>

export const consumeLineSchema = z.union([
	z.strictObject({ itemId: itemIdSchema, quantity: stockQuantitySchema }),
	z.strictObject({ itemId: itemIdSchema, all: z.literal(true) }),
])
export type ConsumeLine = z.input<typeof consumeLineSchema>

export const consumeRequestSchema = z.object({
	requestId: requestIdSchema,
	lines: z
		.array(consumeLineSchema)
		.min(1)
		.max(MAX_CONSUME_LINES)
		.refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length),
})
export type ConsumeRequest = z.input<typeof consumeRequestSchema>

export const adjustLotRequestSchema = z.object({
	requestId: requestIdSchema,
	remaining: z.number().int().min(0).max(MAX_STOCK_QUANTITY),
	expiresOn: localDateSchema.nullable(),
})
export type AdjustLotRequest = z.input<typeof adjustLotRequestSchema>

export const lotSchema = z.object({
	id: lotIdSchema,
	purchasedOn: localDateSchema,
	expiresOn: localDateSchema.nullable(),
	remaining: z.number().int().min(0),
	initialQuantity: z.number().int().min(1),
})
export type LotDto = z.infer<typeof lotSchema>

export const itemDetailResponseSchema = z.object({
	item: itemSchema,
	quantity: z.number().int().min(0),
	nearestExpiresOn: localDateSchema.nullable(),
	onList: z.boolean(),
	lots: z.array(lotSchema),
})
export type ItemDetailResponse = z.infer<typeof itemDetailResponseSchema>

export const stockErrorSchema = z.discriminatedUnion('error', [
	z.object({ error: z.literal('insufficient_stock'), itemId: itemIdSchema, available: z.number().int().min(0) }),
	z.object({ error: z.literal('conflict') }),
	z.object({ error: z.literal('itemNotFound') }),
	z.object({ error: z.literal('lotNotFound') }),
])
export type StockError = z.infer<typeof stockErrorSchema>

export const homeExpiringSchema = z.object({
	lotId: lotIdSchema,
	itemId: itemIdSchema,
	name: z.string(),
	unit: z.string(),
	remaining: z.number().int().min(1),
	itemQuantity: z.number().int().min(1),
	expiresOn: localDateSchema,
	daysLeft: z.number().int(),
})
export type HomeExpiringDto = z.infer<typeof homeExpiringSchema>

export const homeLowSchema = z.object({
	itemId: itemIdSchema,
	name: z.string(),
	unit: z.string(),
	quantity: z.number().int().min(0),
	minQuantity: z.number().int().min(1),
	onList: z.boolean(),
})
export type HomeLowDto = z.infer<typeof homeLowSchema>

export const homeResponseSchema = z.object({
	today: localDateSchema,
	expiring: z.array(homeExpiringSchema),
	low: z.array(homeLowSchema),
})
export type HomeResponse = z.infer<typeof homeResponseSchema>

export const MAX_SHOPPING_LINES = 100

export const shoppingLineSchema = z.object({ itemId: itemIdSchema, quantity: stockQuantitySchema })
export type ShoppingLine = z.input<typeof shoppingLineSchema>

export const addToShoppingRequestSchema = z.object({
	lines: z
		.array(shoppingLineSchema)
		.min(1)
		.max(MAX_SHOPPING_LINES)
		.refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length),
})
export type AddToShoppingRequest = z.input<typeof addToShoppingRequestSchema>

export const addToShoppingResponseSchema = z.object({ itemIds: z.array(itemIdSchema) })
export type AddToShoppingResponse = z.infer<typeof addToShoppingResponseSchema>

export const checkShoppingRequestSchema = z.object({
	requestId: requestIdSchema,
	quantity: stockQuantitySchema,
	expiresOn: localDateSchema.nullable(),
})
export type CheckShoppingRequest = z.input<typeof checkShoppingRequestSchema>

export const shoppingEntrySchema = z.object({
	id: shoppingListEntryIdSchema,
	itemId: itemIdSchema,
	name: z.string(),
	unit: z.string(),
	quantity: z.number().int().min(1),
	itemQuantity: z.number().int().min(0),
	minQuantity: z.number().int().min(1).nullable(),
	storeId: storeIdSchema.nullable(),
	state: z.enum(['open', 'bought']),
	boughtAt: instantSchema.nullable(),
	boughtBy: z.string().nullable(),
})
export type ShoppingEntryDto = z.infer<typeof shoppingEntrySchema>

export const shoppingResponseSchema = z.object({
	entries: z.array(shoppingEntrySchema),
	stores: z.array(storeSchema),
})
export type ShoppingResponse = z.infer<typeof shoppingResponseSchema>

export const shoppingErrorSchema = z.discriminatedUnion('error', [
	z.object({ error: z.literal('itemNotFound') }),
	z.object({ error: z.literal('entryNotFound') }),
	z.object({ error: z.literal('alreadyBought') }),
])
export type ShoppingError = z.infer<typeof shoppingErrorSchema>

export const expiryEstimateResponseSchema = z.object({
	expiresOn: localDateSchema.nullable(),
	source: z.enum(['learned', 'ai', 'none']),
})
export type ExpiryEstimateResponse = z.infer<typeof expiryEstimateResponseSchema>
