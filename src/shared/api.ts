import { z } from 'zod'
import { categoryIdSchema, householdIdSchema, instantSchema, invitationIdSchema, userIdSchema } from './ids'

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
