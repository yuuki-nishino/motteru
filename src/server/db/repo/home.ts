import { and, asc, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import type { HomeResponse } from '../../../shared/api'
import type { LocalDate } from '../../../shared/ids'
import { MAX_HOME_EXPIRING, daysLeft, nearExpiryCutoff } from '../../../shared/stock'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { item, lot } from '../schema'

const byName = (a: string, b: string) => a.localeCompare(b, 'ja')

export async function getHome(db: Db, scope: HouseholdScope, today: LocalDate): Promise<HomeResponse> {
	const nearest = db
		.select({
			lotId: lot.id,
			itemId: lot.itemId,
			name: item.name,
			unit: item.unit,
			remaining: lot.remaining,
			expiresOn: sql<LocalDate>`${lot.expiresOn}`.as('expires_on'),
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
		.limit(MAX_HOME_EXPIRING)
		.as('nearest')
	const [expiring, lowRows] = await db.batch([
		db
			.select({
				lotId: nearest.lotId,
				itemId: nearest.itemId,
				name: nearest.name,
				unit: nearest.unit,
				remaining: nearest.remaining,
				expiresOn: nearest.expiresOn,
				itemQuantity: sql<number>`(SELECT SUM(sibling.remaining) FROM lot AS sibling WHERE sibling.household_id = ${scope.householdId} AND sibling.item_id = nearest.item_id AND sibling.remaining > 0)`.mapWith(Number),
			})
			.from(nearest)
			.orderBy(asc(nearest.expiresOn), asc(nearest.name), asc(nearest.lotId)),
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
