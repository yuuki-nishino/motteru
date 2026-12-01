import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { CategoryId, HouseholdId, IdentityId, InvitationId, Instant, ItemId, StoreId, UserId } from '../../shared/ids'

export const user = sqliteTable('user', {
	id: text().$type<UserId>().primaryKey(),
	displayName: text().notNull(),
	createdAt: text().$type<Instant>().notNull(),
})

export const identity = sqliteTable(
	'identity',
	{
		id: text().$type<IdentityId>().primaryKey(),
		userId: text()
			.$type<UserId>()
			.notNull()
			.references(() => user.id),
		provider: text().$type<'google' | 'apple'>().notNull(),
		subject: text().notNull(),
		email: text(),
		createdAt: text().$type<Instant>().notNull(),
	},
	(t) => [unique().on(t.provider, t.subject)],
)

export const session = sqliteTable('session', {
	tokenHash: text().primaryKey(),
	userId: text()
		.$type<UserId>()
		.notNull()
		.references(() => user.id),
	expiresAt: text().$type<Instant>().notNull(),
})

export const household = sqliteTable('household', {
	id: text().$type<HouseholdId>().primaryKey(),
	name: text().notNull(),
	timeZone: text().$type<'Asia/Tokyo'>().notNull().default('Asia/Tokyo'),
	createdAt: text().$type<Instant>().notNull(),
})

export const membership = sqliteTable(
	'membership',
	{
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		userId: text()
			.$type<UserId>()
			.notNull()
			.unique()
			.references(() => user.id),
		role: text().$type<'owner' | 'member'>().notNull(),
		joinedAt: text().$type<Instant>().notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.householdId, t.userId] }),
		check('membership_role', sql`${t.role} IN ('owner', 'member')`),
	],
)

export const category = sqliteTable(
	'category',
	{
		id: text().$type<CategoryId>().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		name: text().notNull(),
		sortOrder: integer().notNull(),
	},
	(t) => [unique().on(t.householdId, t.id)],
)

export const store = sqliteTable(
	'store',
	{
		id: text().$type<StoreId>().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		name: text().notNull(),
		sortOrder: integer().notNull(),
	},
	(t) => [unique().on(t.householdId, t.id)],
)

export const item = sqliteTable(
	'item',
	{
		id: text().$type<ItemId>().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		name: text().notNull(),
		unit: text().notNull(),
		categoryId: text().$type<CategoryId>().notNull(),
		usualStoreId: text().$type<StoreId>(),
		minQuantity: integer(),
		barcode: text(),
		createdAt: text().$type<Instant>().notNull(),
		updatedAt: text().$type<Instant>().notNull(),
		archivedAt: text().$type<Instant>(),
	},
	(t) => [
		unique().on(t.householdId, t.id),
		foreignKey({ columns: [t.householdId, t.categoryId], foreignColumns: [category.householdId, category.id] }),
		foreignKey({ columns: [t.householdId, t.usualStoreId], foreignColumns: [store.householdId, store.id] }),
		uniqueIndex('item_household_barcode')
			.on(t.householdId, t.barcode)
			.where(sql`${t.barcode} IS NOT NULL`),
		index('item_household_category').on(t.householdId, t.categoryId),
		index('item_household_store').on(t.householdId, t.usualStoreId),
		check('item_min_quantity', sql`${t.minQuantity} IS NULL OR ${t.minQuantity} >= 1`),
	],
)

export const invitation = sqliteTable(
	'invitation',
	{
		id: text().$type<InvitationId>().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		tokenHash: text().notNull().unique(),
		createdBy: text()
			.$type<UserId>()
			.notNull()
			.references(() => user.id),
		createdAt: text().$type<Instant>().notNull(),
		expiresAt: text().$type<Instant>().notNull(),
		state: text().$type<'pending' | 'accepted' | 'revoked'>().notNull(),
		acceptedBy: text()
			.$type<UserId>()
			.references(() => user.id),
		acceptedAt: text().$type<Instant>(),
		revokedAt: text().$type<Instant>(),
	},
	(t) => [
		index('invitation_household_state').on(t.householdId, t.state),
		check(
			'invitation_state',
			sql`(${t.state} = 'pending' AND ${t.acceptedBy} IS NULL AND ${t.acceptedAt} IS NULL AND ${t.revokedAt} IS NULL)
				OR (${t.state} = 'accepted' AND ${t.acceptedBy} IS NOT NULL AND ${t.acceptedAt} IS NOT NULL AND ${t.revokedAt} IS NULL)
				OR (${t.state} = 'revoked' AND ${t.revokedAt} IS NOT NULL AND ${t.acceptedBy} IS NULL AND ${t.acceptedAt} IS NULL)`,
		),
	],
)
