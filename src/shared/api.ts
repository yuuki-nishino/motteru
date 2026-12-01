import { z } from 'zod'
import {
	categoryIdSchema,
	householdIdSchema,
	instantSchema,
	invitationIdSchema,
	itemIdSchema,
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

export const itemRequestSchema = z.object({
	name: z.string().trim().min(1).max(60),
	unit: z.string().trim().min(1).max(10),
	categoryId: categoryIdSchema,
	usualStoreId: storeIdSchema.nullable(),
	minQuantity: z.number().int().min(1).max(999).nullable(),
})
export type ItemRequest = z.input<typeof itemRequestSchema>
export type ItemFields = z.infer<typeof itemRequestSchema>

export const inventoryItemSchema = itemSchema.extend({ quantity: z.number().int().min(0) })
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
