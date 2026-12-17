import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, primaryKey, real, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type {
	AiUsageId,
	CategoryId,
	HouseholdId,
	IdentityId,
	Instant,
	InvitationId,
	ItemId,
	LocalDate,
	LotId,
	ShoppingListEntryId,
	StockEventId,
	StoreId,
	UserId,
} from '../../shared/ids'
import type { StockSource } from '../../shared/stock'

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
		shelfLifeDays: integer(),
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
		index('item_household_essential')
			.on(t.householdId, t.id, t.name, t.unit, t.minQuantity)
			.where(sql`${t.minQuantity} IS NOT NULL AND ${t.archivedAt} IS NULL`),
		check('item_min_quantity', sql`${t.minQuantity} IS NULL OR ${t.minQuantity} >= 1`),
		check('item_shelf_life_days', sql`${t.shelfLifeDays} IS NULL OR ${t.shelfLifeDays} = -1 OR ${t.shelfLifeDays} BETWEEN 0 AND 3650`),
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

export const lot = sqliteTable(
	'lot',
	{
		id: text().$type<LotId>().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		itemId: text().$type<ItemId>().notNull(),
		initialQuantity: integer().notNull(),
		remaining: integer().notNull(),
		expiresOn: text().$type<LocalDate>(),
		purchasedOn: text().$type<LocalDate>().notNull(),
		createdAt: text().$type<Instant>().notNull(),
	},
	(t) => [
		unique().on(t.householdId, t.id),
		unique().on(t.householdId, t.id, t.itemId),
		foreignKey({ columns: [t.householdId, t.itemId], foreignColumns: [item.householdId, item.id] }),
		index('lot_household_item_open')
			.on(t.householdId, t.itemId, t.expiresOn, t.remaining)
			.where(sql`${t.remaining} > 0`),
		index('lot_household_expiry_open')
			.on(t.householdId, t.expiresOn, t.id, t.itemId, t.remaining)
			.where(sql`${t.remaining} > 0 AND ${t.expiresOn} IS NOT NULL`),
		check('lot_initial_quantity', sql`${t.initialQuantity} >= 1`),
		check('lot_remaining', sql`${t.remaining} >= 0`),
	],
)

export const stockEvent = sqliteTable(
	'stock_event',
	{
		id: text().$type<StockEventId>().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		actorUserId: text()
			.$type<UserId>()
			.notNull()
			.references(() => user.id),
		requestId: text().notNull(),
		source: text().$type<StockSource>().notNull(),
		createdAt: text().$type<Instant>().notNull(),
	},
	(t) => [
		unique().on(t.householdId, t.id),
		unique().on(t.householdId, t.requestId),
		check('stock_event_source', sql`${t.source} IN ('manual', 'shopping', 'text', 'voice', 'receipt')`),
	],
)

export const stockEventLine = sqliteTable(
	'stock_event_line',
	{
		eventId: text().$type<StockEventId>().notNull(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		itemId: text().$type<ItemId>().notNull(),
		lotId: text().$type<LotId>().notNull(),
		delta: integer().notNull(),
		reason: text().$type<'restock' | 'consume' | 'adjust'>().notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.eventId, t.lotId] }),
		foreignKey({ columns: [t.householdId, t.eventId], foreignColumns: [stockEvent.householdId, stockEvent.id] }),
		foreignKey({
			columns: [t.householdId, t.lotId, t.itemId],
			foreignColumns: [lot.householdId, lot.id, lot.itemId],
		}),
		check(
			'stock_event_line_reason',
			sql`(${t.reason} = 'restock' AND ${t.delta} > 0) OR (${t.reason} = 'consume' AND ${t.delta} < 0) OR (${t.reason} = 'adjust' AND ${t.delta} <> 0)`,
		),
	],
)

export const shoppingListEntry = sqliteTable(
	'shopping_list_entry',
	{
		id: text().$type<ShoppingListEntryId>().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		itemId: text().$type<ItemId>().notNull(),
		quantity: integer().notNull(),
		addedBy: text()
			.$type<UserId>()
			.notNull()
			.references(() => user.id),
		addedAt: text().$type<Instant>().notNull(),
		state: text().$type<'open' | 'bought'>().notNull(),
		boughtAt: text().$type<Instant>(),
		eventId: text().$type<StockEventId>(),
	},
	(t) => [
		unique().on(t.householdId, t.id),
		foreignKey({ columns: [t.householdId, t.itemId], foreignColumns: [item.householdId, item.id] }),
		foreignKey({ columns: [t.householdId, t.eventId], foreignColumns: [stockEvent.householdId, stockEvent.id] }),
		uniqueIndex('shopping_open_item')
			.on(t.householdId, t.itemId)
			.where(sql`${t.state} = 'open'`),
		index('shopping_household_bought')
			.on(t.householdId, t.boughtAt)
			.where(sql`${t.state} = 'bought'`),
		check('shopping_quantity', sql`${t.quantity} BETWEEN 1 AND 999`),
		check(
			'shopping_state',
			sql`(${t.state} = 'open' AND ${t.boughtAt} IS NULL AND ${t.eventId} IS NULL) OR (${t.state} = 'bought' AND ${t.boughtAt} IS NOT NULL)`,
		),
	],
)

export const aiUsage = sqliteTable(
	'ai_usage',
	{
		id: text().$type<AiUsageId>().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		kind: text().$type<'text' | 'receipt' | 'transcribe' | 'expiry'>().notNull(),
		model: text().notNull(),
		inputTokens: integer().notNull(),
		outputTokens: integer().notNull(),
		costMicroYen: integer().notNull(),
		createdAt: text().$type<Instant>().notNull(),
	},
	(t) => [
		index('ai_usage_household_created').on(t.householdId, t.createdAt),
		check('ai_usage_kind', sql`${t.kind} IN ('text', 'receipt', 'transcribe', 'expiry')`),
		check('ai_usage_counts', sql`${t.inputTokens} >= 0 AND ${t.outputTokens} >= 0 AND ${t.costMicroYen} >= 0`),
	],
)

// ステージングだけの音声評価（PR9）。文ごと・やり方ごとに1行。
export const labVoiceResult = sqliteTable(
	'lab_voice_result',
	{
		id: text().primaryKey(),
		householdId: text()
			.$type<HouseholdId>()
			.notNull()
			.references(() => household.id),
		sentenceId: text().notNull(),
		method: text().$type<'browser' | 'ai'>().notNull(),
		mode: text().$type<'concurrent' | 'sequential'>().notNull(),
		attempt: integer().notNull(),
		transcript: text().notNull(),
		latencyMs: integer().notNull(),
		audioSeconds: real(),
		error: text(),
		userAgent: text().notNull(),
		createdAt: text().$type<Instant>().notNull(),
	},
	(t) => [
		index('lab_voice_result_household_sentence').on(t.householdId, t.sentenceId),
		check('lab_voice_result_method', sql`${t.method} IN ('browser', 'ai')`),
		check('lab_voice_result_mode', sql`${t.mode} IN ('concurrent', 'sequential')`),
		check('lab_voice_result_numbers', sql`${t.attempt} >= 1 AND ${t.latencyMs} >= 0`),
	],
)
