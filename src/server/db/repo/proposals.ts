import { and, asc, eq, gte, isNull, sql } from 'drizzle-orm'
import type { ProposalItemDto } from '../../../shared/proposalApi'
import { type AiUsageId, type HouseholdId, type Instant, type ItemId, newAiUsageId, toInstant } from '../../../shared/ids'
import { inIds } from '../../commands/stockSupport'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { aiUsage, category, item, store } from '../schema'
import { boughtVisibleSince } from './shopping'

export type MasterRow = { id: ItemId; name: string; categoryName: string }

// 同じ名前の列（item.name と category.name、store.name）は別名にする。ステージングの行数メーター（src/server/db/meter.ts）は
// 列名で行を読むので、別名がないと片方がつぶれる。
export const loadMaster = (db: Db, scope: HouseholdScope): Promise<MasterRow[]> =>
	db
		.select({ id: item.id, name: item.name, categoryName: sql<string>`${category.name}`.as('category_name') })
		.from(item)
		.innerJoin(category, and(eq(category.householdId, item.householdId), eq(category.id, item.categoryId)))
		.where(and(eq(item.householdId, scope.householdId), isNull(item.archivedAt)))
		.orderBy(asc(category.sortOrder), asc(item.name), asc(item.id))

// 案が指す品目の今の状態を、1回のクエリで読む。
// boughtRecently は、買い物リストで今から BOUGHT_VISIBLE_HOURS 以内に bought になった項目があるか（部分インデックス shopping_household_bought）。
export const loadProposalItems = (db: Db, scope: HouseholdScope, ids: readonly ItemId[], now: Date): Promise<ProposalItemDto[]> => {
	const boughtSince = boughtVisibleSince(now)
	return ids.length === 0
		? Promise.resolve([])
		: db
				.select({
					id: item.id,
					name: item.name,
					quantity: sql<number>`COALESCE((SELECT SUM(open_lot.remaining) FROM lot AS open_lot WHERE open_lot.household_id = item.household_id AND open_lot.item_id = item.id AND open_lot.remaining > 0), 0)`.mapWith(Number),
					minQuantity: item.minQuantity,
					usualStoreName: sql<string | null>`${store.name}`.as('usual_store_name'),
					onList: sql<boolean>`EXISTS (SELECT 1 FROM shopping_list_entry AS listed WHERE listed.household_id = item.household_id AND listed.item_id = item.id AND listed.state = 'open')`.mapWith(Boolean),
					boughtRecently: sql<boolean>`EXISTS (SELECT 1 FROM shopping_list_entry AS bought WHERE bought.household_id = item.household_id AND bought.item_id = item.id AND bought.state = 'bought' AND bought.bought_at >= ${boughtSince})`.mapWith(Boolean),
				})
				.from(item)
				.leftJoin(store, and(eq(store.householdId, item.householdId), eq(store.id, item.usualStoreId)))
				.where(and(eq(item.householdId, scope.householdId), isNull(item.archivedAt), sql`${item.id} IN ${inIds(ids)}`))
}

export type AiUsageRow = { kind: 'text' | 'receipt' | 'transcribe' | 'expiry'; model: string; inputTokens: number; outputTokens: number; costMicroYen: number }

export async function recordAiUsage(db: Db, householdId: HouseholdId, row: AiUsageRow, now: Date, id: AiUsageId = newAiUsageId()): Promise<void> {
	await db.insert(aiUsage).values({ id, householdId, ...row, createdAt: toInstant(now) })
}

export async function usageSince(db: Db, scope: HouseholdScope, since: Instant) {
	const [row] = await db
		.select({
			calls: sql<number>`COUNT(*)`.mapWith(Number),
			costMicroYen: sql<number>`COALESCE(SUM(${aiUsage.costMicroYen}), 0)`.mapWith(Number),
		})
		.from(aiUsage)
		.where(and(eq(aiUsage.householdId, scope.householdId), gte(aiUsage.createdAt, since)))
	return row ?? { calls: 0, costMicroYen: 0 }
}
