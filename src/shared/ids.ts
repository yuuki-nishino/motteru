import { z } from 'zod'

export type Brand<T, B extends string> = T & { readonly __brand: B }

export type UserId = Brand<string, 'UserId'>
export type IdentityId = Brand<string, 'IdentityId'>
export type HouseholdId = Brand<string, 'HouseholdId'>
export type CategoryId = Brand<string, 'CategoryId'>
export type StoreId = Brand<string, 'StoreId'>
export type ItemId = Brand<string, 'ItemId'>
export type InvitationId = Brand<string, 'InvitationId'>
export type LotId = Brand<string, 'LotId'>
export type StockEventId = Brand<string, 'StockEventId'>
export type ShoppingListEntryId = Brand<string, 'ShoppingListEntryId'>
export type AiUsageId = Brand<string, 'AiUsageId'>
export type Instant = Brand<string, 'Instant'>
export type LocalDate = Brand<string, 'LocalDate'>

const brandedUuid = <T extends string>() => z.uuid().transform((s) => s as T)

export const userIdSchema = brandedUuid<UserId>()
export const identityIdSchema = brandedUuid<IdentityId>()
export const householdIdSchema = brandedUuid<HouseholdId>()
export const categoryIdSchema = brandedUuid<CategoryId>()
export const storeIdSchema = brandedUuid<StoreId>()
export const itemIdSchema = brandedUuid<ItemId>()
export const invitationIdSchema = brandedUuid<InvitationId>()
export const lotIdSchema = brandedUuid<LotId>()
export const stockEventIdSchema = brandedUuid<StockEventId>()
export const shoppingListEntryIdSchema = brandedUuid<ShoppingListEntryId>()
export const instantSchema = z.iso.datetime().transform((s) => s as Instant)
export const localDateSchema = z.iso.date().transform((s) => s as LocalDate)

export const newUserId = (): UserId => crypto.randomUUID() as UserId
export const newIdentityId = (): IdentityId => crypto.randomUUID() as IdentityId
export const newHouseholdId = (): HouseholdId => crypto.randomUUID() as HouseholdId
export const newCategoryId = (): CategoryId => crypto.randomUUID() as CategoryId
export const newStoreId = (): StoreId => crypto.randomUUID() as StoreId
export const newItemId = (): ItemId => crypto.randomUUID() as ItemId

export const newAiUsageId = (): AiUsageId => crypto.randomUUID() as AiUsageId
export const newInvitationId = (): InvitationId => crypto.randomUUID() as InvitationId
export const newLotId = (): LotId => crypto.randomUUID() as LotId
export const newStockEventId = (): StockEventId => crypto.randomUUID() as StockEventId
export const newShoppingListEntryId = (): ShoppingListEntryId => crypto.randomUUID() as ShoppingListEntryId

// ID を作る口。起動時のウォームアップは、グローバルスコープで乱数を使えないので、決まった ID を返す口を渡す。
export type IdFactory = {
	aiUsage: () => AiUsageId
	item: () => ItemId
	lot: () => LotId
	shoppingEntry: () => ShoppingListEntryId
	stockEvent: () => StockEventId
}

export const realIds: IdFactory = {
	aiUsage: newAiUsageId,
	item: newItemId,
	lot: newLotId,
	shoppingEntry: newShoppingListEntryId,
	stockEvent: newStockEventId,
}

export const toInstant = (date: Date): Instant => date.toISOString() as Instant
