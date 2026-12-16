import { and, asc, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import type { HomeResponse } from '../../../shared/api'
import type { ItemId, LocalDate, LotId } from '../../../shared/ids'
import { MAX_HOME_EXPIRING, daysLeft, nearExpiryCutoff } from '../../../shared/stock'
import type { HouseholdScope } from '../../auth/scope'
import type { Db } from '../client'
import { item, lot } from '../schema'

const byName = (a: string, b: string) => a.localeCompare(b, 'ja')

export async function getHome(db: Db, scope: HouseholdScope, today: LocalDate): Promise<HomeResponse> {
	const nearest = db.$with('nearest').as(
		db
			.select({
				lotId: sql<LotId>`${lot.id}`.as('lot_id'),
				itemId: sql<ItemId>`${lot.itemId}`.as('item_id'),
				name: sql<string>`${item.name}`.as('name'),
				unit: sql<string>`${item.unit}`.as('unit'),
				remaining: sql<number>`${lot.remaining}`.as('remaining'),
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
			.limit(MAX_HOME_EXPIRING),
	)
	const quantities = db.$with('quantities').as(
		db
			.select({
				itemId: sql<ItemId>`nearest.item_id`.as('item_id'),
				quantity: sql<number>`(SELECT SUM(sibling.remaining) FROM lot AS sibling WHERE sibling.household_id = ${scope.householdId} AND sibling.item_id = nearest.item_id AND sibling.remaining > 0)`.as('quantity'),
			})
			.from(nearest)
			.groupBy(sql`nearest.item_id`),
	)
	const [expiring, lowRows] = await db.batch([
		db
			.with(nearest, quantities)
			.select({
				lotId: sql<LotId>`nearest.lot_id`,
				itemId: sql<ItemId>`nearest.item_id`,
				name: sql<string>`nearest.name`,
				unit: sql<string>`nearest.unit`,
				remaining: sql<number>`nearest.remaining`,
				expiresOn: sql<LocalDate>`nearest.expires_on`,
				itemQuantity: sql<number>`quantities.quantity`.mapWith(Number),
			})
			.from(nearest)
			.innerJoin(quantities, sql`quantities.item_id = nearest.item_id`)
			.orderBy(sql`nearest.expires_on, nearest.name, nearest.lot_id`),
		db
			.select({
				itemId: item.id,
				name: item.name,
				unit: item.unit,
				quantity: sql<number>`COALESCE((SELECT SUM(open_lot.remaining) FROM lot AS open_lot WHERE open_lot.household_id = item.household_id AND open_lot.item_id = item.id AND open_lot.remaining > 0), 0)`.mapWith(Number),
				minQuantity: sql<number>`${item.minQuantity}`,
				onList: sql<boolean>`EXISTS (SELECT 1 FROM shopping_list_entry AS listed WHERE listed.household_id = item.household_id AND listed.item_id = item.id AND listed.state = 'open')`.mapWith(Boolean),
			})
			.from(item)
			.where(and(eq(item.householdId, scope.householdId), isNull(item.archivedAt), isNotNull(item.minQuantity))),
	])
	const low = lowRows.filter((row) => row.quantity < row.minQuantity).sort(
		(a, b) => a.quantity / a.minQuantity - b.quantity / b.minQuantity || byName(a.name, b.name),
	)
	return {
		today,
		expiring: expiring.map((row) => ({ ...row, daysLeft: daysLeft(row.expiresOn, today) })),
		low,
	}
}
