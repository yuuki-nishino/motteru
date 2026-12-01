import { sql } from 'drizzle-orm'
import { check, integer, primaryKey, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import type { CategoryId, HouseholdId, IdentityId, Instant, UserId } from '../../shared/ids'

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
