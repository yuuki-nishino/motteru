import type { Instant, LocalDate, LotId } from './ids'

export type StockSource = 'manual' | 'shopping' | 'text' | 'voice' | 'receipt'

export type LotState = {
	readonly id: LotId
	readonly remaining: number
	readonly expiresOn: LocalDate | null
	readonly purchasedOn: LocalDate
	readonly createdAt: Instant
}

export type Take = { readonly lotId: LotId; readonly take: number }

export type Allocation =
	| { kind: 'ok'; takes: Take[] }
	| { kind: 'insufficient_stock'; available: number }

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function compareLots(a: LotState, b: LotState): number {
	if (a.expiresOn !== b.expiresOn) {
		if (a.expiresOn === null) return 1
		if (b.expiresOn === null) return -1
		return compare(a.expiresOn, b.expiresOn)
	}
	return compare(a.purchasedOn, b.purchasedOn) || compare(a.createdAt, b.createdAt) || compare(a.id, b.id)
}

export const lotOrder = <T extends LotState>(lots: readonly T[]): T[] => [...lots].sort(compareLots)

export const availableQuantity = (lots: readonly LotState[]): number =>
	lots.reduce((sum, lot) => sum + lot.remaining, 0)

export function allocateConsumption(lots: readonly LotState[], quantity: number): Allocation {
	const available = availableQuantity(lots)
	if (quantity > available) return { kind: 'insufficient_stock', available }
	const takes: Take[] = []
	let left = quantity
	for (const lot of lotOrder(lots)) {
		if (left === 0) break
		if (lot.remaining === 0) continue
		const take = Math.min(lot.remaining, left)
		takes.push({ lotId: lot.id, take })
		left -= take
	}
	return { kind: 'ok', takes }
}

export const allocateAll = (lots: readonly LotState[]): Take[] =>
	lotOrder(lots)
		.filter((lot) => lot.remaining > 0)
		.map((lot) => ({ lotId: lot.id, take: lot.remaining }))

const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000

export const todayInTokyo = (now: Date): LocalDate =>
	new Date(now.getTime() + TOKYO_OFFSET_MS).toISOString().slice(0, 10) as LocalDate
