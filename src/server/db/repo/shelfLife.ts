import { and, eq, isNull, sql } from 'drizzle-orm'
import type { ItemId, LocalDate } from '../../../shared/ids'
import { daysLeft } from '../../../shared/stock'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { category, item } from '../schema'

export type ShelfLife = { kind: 'unknown' } | { kind: 'none' } | { kind: 'days'; days: number }

export const MAX_SHELF_LIFE_DAYS = 3650

// item.shelf_life_days の列の中だけで使う印。外には ShelfLife で出す。
const NO_EXPIRY = -1

export const parseShelfLife = (column: number | null): ShelfLife =>
	column === null ? { kind: 'unknown' } : column === NO_EXPIRY ? { kind: 'none' } : { kind: 'days', days: column }

export const encodeShelfLife = (life: ShelfLife): number | null =>
	life.kind === 'unknown' ? null : life.kind === 'none' ? NO_EXPIRY : life.days

export const clampShelfLifeDays = (days: number): number => Math.min(MAX_SHELF_LIFE_DAYS, Math.max(0, Math.trunc(days)))

export const shelfLifeBetween = (purchasedOn: LocalDate, expiresOn: LocalDate): number =>
	clampShelfLifeDays(daysLeft(expiresOn, purchasedOn))

// 人が入れた期限つきの補充と同じ batch に入れる。期限が null の補充では呼ばない。
export const learnShelfLife = (db: Db, scope: HouseholdScope, itemId: ItemId, days: number) =>
	db
		.update(item)
		.set({ shelfLifeDays: days })
		.where(and(eq(item.id, itemId), eq(item.householdId, scope.householdId)))

export async function getItemForEstimate(db: Db, scope: HouseholdScope, itemId: ItemId) {
	const [row] = await db
		// 同じ列名（name）を2つ選ばない。EXPOSE_D1_ROWS のときの D1 の計測（meter.ts）が、列名で行をまとめてしまうため。
		.select({ name: item.name, categoryName: sql<string>`${category.name}`.as('category_name'), shelfLifeDays: item.shelfLifeDays })
		.from(item)
		.innerJoin(category, and(eq(category.householdId, item.householdId), eq(category.id, item.categoryId)))
		.where(and(eq(item.id, itemId), eq(item.householdId, scope.householdId), isNull(item.archivedAt)))
	return row ? { name: row.name, categoryName: row.categoryName, shelfLife: parseShelfLife(row.shelfLifeDays) } : null
}

// 呼んでいる間に人の補充が先に覚えさせていたら、そちらを残す。
export const storeEstimatedShelfLife = (db: Db, scope: HouseholdScope, itemId: ItemId, life: Exclude<ShelfLife, { kind: 'unknown' }>) =>
	db
		.update(item)
		.set({ shelfLifeDays: encodeShelfLife(life) })
		.where(and(eq(item.id, itemId), eq(item.householdId, scope.householdId), isNull(item.shelfLifeDays)))
