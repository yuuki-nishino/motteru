import { z } from 'zod'
import { categoryIdSchema, householdIdSchema, userIdSchema } from './ids'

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

export const householdResponseSchema = z.object({
	household: householdSchema,
	categories: z.array(categorySchema),
})
export type HouseholdResponse = z.infer<typeof householdResponseSchema>
