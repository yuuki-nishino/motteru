import { z } from 'zod'

export type Brand<T, B extends string> = T & { readonly __brand: B }

export type UserId = Brand<string, 'UserId'>
export type IdentityId = Brand<string, 'IdentityId'>
export type HouseholdId = Brand<string, 'HouseholdId'>
export type CategoryId = Brand<string, 'CategoryId'>
export type InvitationId = Brand<string, 'InvitationId'>
export type Instant = Brand<string, 'Instant'>
export type LocalDate = Brand<string, 'LocalDate'>

const brandedUuid = <T extends string>() => z.uuid().transform((s) => s as T)

export const userIdSchema = brandedUuid<UserId>()
export const identityIdSchema = brandedUuid<IdentityId>()
export const householdIdSchema = brandedUuid<HouseholdId>()
export const categoryIdSchema = brandedUuid<CategoryId>()
export const invitationIdSchema = brandedUuid<InvitationId>()
export const instantSchema = z.iso.datetime().transform((s) => s as Instant)
export const localDateSchema = z.iso.date().transform((s) => s as LocalDate)

export const newUserId = (): UserId => crypto.randomUUID() as UserId
export const newIdentityId = (): IdentityId => crypto.randomUUID() as IdentityId
export const newHouseholdId = (): HouseholdId => crypto.randomUUID() as HouseholdId
export const newCategoryId = (): CategoryId => crypto.randomUUID() as CategoryId

export const newInvitationId = (): InvitationId => crypto.randomUUID() as InvitationId

export const toInstant = (date: Date): Instant => date.toISOString() as Instant
