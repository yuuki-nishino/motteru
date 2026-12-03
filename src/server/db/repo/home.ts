import { and, asc, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import type { HomeResponse } from '../../../shared/api'
import type { LocalDate } from '../../../shared/ids'
import { MAX_HOME_EXPIRING, daysLeft, nearExpiryCutoff } from '../../../shared/stock'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { item, lot } from '../schema'

const byName = (a: string, b: string) => a.localeCompare(b, 'ja')

export async function getHome(db: Db, scope: HouseholdScope, today: LocalDate): Promise<HomeResponse> {
	const openLots = (alias: string) =>
		sql`(SELECT SUM(${sql.raw(alias)}.remaining) FROM lot AS ${sql.raw(alias)} WHERE ${sql.raw(alias)}.household_id = ${lot.householdId} AND ${sql.raw(alias)}.item_id = ${lot.itemId} AND ${sql.raw(alias)}.remaining > 0)`
	const [expiring, lowRows] = await db.batch([
		db
			.select({
				lotId: lot.id,
				itemId: lot.itemId,
				name: item.name,
				unit: item.unit,
				remaining: lot.remaining,
				itemQuantity: sql<number>`${openLots('sibling')}`.mapWith(Number),
				expiresOn: sql<LocalDate>`${lot.expiresOn}`,
			})
			.from(lot)
			.innerJoin(item, and(eq(item.householdId, lot.householdId), eq(item.id, lot.itemId)))
			.where(
				and(
					eq(lot.householdId, scope.householdId),
					sql`${lot.remaining} > 0`,
					isNotNull(lot.expiresOn),
					lte(lot.expiresOn, nearExpiryCutoff(today)),
					isNull(item.archivedAt),
				),
			)
			.orderBy(asc(lot.expiresOn), asc(item.name), asc(lot.id))
			.limit(MAX_HOME_EXPIRING),
		db
			.select({
				itemId: item.id,
				name: item.name,
				unit: item.unit,
				quantity: sql<number>`COALESCE(SUM(${lot.remaining}), 0)`.mapWith(Number),
				minQuantity: sql<number>`${item.minQuantity}`,
			})
			.from(item)
			.leftJoin(
				lot,
				and(eq(lot.householdId, item.householdId), eq(lot.itemId, item.id), sql`${lot.remaining} > 0`),
			)
			.where(and(eq(item.householdId, scope.householdId), isNull(item.archivedAt), isNotNull(item.minQuantity)))
			.groupBy(item.id)
			.having(sql`COALESCE(SUM(${lot.remaining}), 0) < ${item.minQuantity}`),
	])
	const low = lowRows.sort(
		(a, b) => a.quantity / a.minQuantity - b.quantity / b.minQuantity || byName(a.name, b.name),
	)
	return {
		today,
		expiring: expiring.map((row) => ({ ...row, daysLeft: daysLeft(row.expiresOn, today) })),
		low,
	}
}
