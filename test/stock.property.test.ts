import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Instant, LocalDate, LotId } from '../src/shared/ids'
import { allocateAll, allocateConsumption, lotOrder, todayInTokyo, type LotState } from '../src/shared/stock'

const date = fc.integer({ min: 1, max: 28 }).map((day) => `2026-12-${String(day).padStart(2, '0')}` as LocalDate)

const lotsArb = fc
	.array(
		fc.record({
			remaining: fc.integer({ min: 0, max: 20 }),
			expiresOn: fc.option(date, { nil: null }),
			purchasedOn: date,
			createdAt: fc.integer({ min: 0, max: 1000 }).map((n) => `2026-11-01T00:00:${String(n).padStart(4, '0')}Z` as Instant),
		}),
		{ maxLength: 12 },
	)
	.map((rows): LotState[] => rows.map((row, i) => ({ ...row, id: `lot-${String(i).padStart(3, '0')}` as LotId })))

const total = (lots: readonly LotState[]) => lots.reduce((sum, lot) => sum + lot.remaining, 0)

describe('allocateConsumption', () => {
	it('takes exactly the requested quantity and never more than a lot holds', () => {
		fc.assert(
			fc.property(lotsArb, fc.integer({ min: 1, max: 300 }), (lots, quantity) => {
				const result = allocateConsumption(lots, quantity)
				if (result.kind !== 'ok') return
				const taken = result.takes.reduce((sum, t) => sum + t.take, 0)
				expect(taken).toBe(quantity)
				for (const { lotId, take } of result.takes) {
					const lot = lots.find((l) => l.id === lotId)
					expect(take).toBeGreaterThan(0)
					expect(lot && lot.remaining - take).toBeGreaterThanOrEqual(0)
				}
				expect(new Set(result.takes.map((t) => t.lotId)).size).toBe(result.takes.length)
			}),
		)
	})

	it('empties earlier lots before touching a later one', () => {
		fc.assert(
			fc.property(lotsArb, fc.integer({ min: 1, max: 300 }), (lots, quantity) => {
				const result = allocateConsumption(lots, quantity)
				if (result.kind !== 'ok') return
				const taken = new Map(result.takes.map((t) => [t.lotId, t.take]))
				const ordered = lotOrder(lots)
				const lastTouched = ordered.reduce((last, lot, i) => (taken.has(lot.id) ? i : last), -1)
				for (const lot of ordered.slice(0, Math.max(lastTouched, 0))) {
					expect(lot.remaining - (taken.get(lot.id) ?? 0)).toBe(0)
				}
			}),
		)
	})

	it('puts a lot with an earlier expiry before a later one regardless of input order', () => {
		fc.assert(
			fc.property(lotsArb, fc.integer({ min: 1, max: 300 }), (lots, quantity) => {
				const result = allocateConsumption(lots, quantity)
				if (result.kind !== 'ok') return
				const taken = new Set(result.takes.map((t) => t.lotId))
				for (const later of lots.filter((l) => taken.has(l.id))) {
					for (const earlier of lots) {
						if (earlier.expiresOn !== null && (later.expiresOn === null || earlier.expiresOn < later.expiresOn)) {
							const took = result.takes.find((t) => t.lotId === earlier.id)?.take ?? 0
							expect(earlier.remaining - took).toBe(0)
						}
					}
				}
			}),
		)
	})

	it('rejects a quantity above the total and reports what is available', () => {
		fc.assert(
			fc.property(lotsArb, fc.integer({ min: 1, max: 300 }), (lots, quantity) => {
				const result = allocateConsumption(lots, quantity)
				if (quantity > total(lots)) expect(result).toEqual({ kind: 'insufficient_stock', available: total(lots) })
				else expect(result.kind).toBe('ok')
			}),
		)
	})

	it('allocateAll drains every lot with stock and skips empty ones', () => {
		fc.assert(
			fc.property(lotsArb, (lots) => {
				const takes = allocateAll(lots)
				expect(takes.reduce((sum, t) => sum + t.take, 0)).toBe(total(lots))
				expect(takes.every((t) => t.take > 0)).toBe(true)
			}),
		)
	})
})

describe('lotOrder', () => {
	it('orders by expiry with no expiry last, then purchase date, creation time and id', () => {
		const lot = (id: string, expiresOn: string | null, purchasedOn: string, createdAt: string): LotState => ({
			id: id as LotId,
			remaining: 1,
			expiresOn: expiresOn as LocalDate | null,
			purchasedOn: purchasedOn as LocalDate,
			createdAt: createdAt as Instant,
		})
		const ordered = lotOrder([
			lot('e', null, '2026-11-01', '2026-11-01T00:00:00Z'),
			lot('d', '2026-12-05', '2026-11-29', '2026-11-29T00:00:00Z'),
			lot('c', '2026-12-01', '2026-11-26', '2026-11-26T00:00:02Z'),
			lot('b', '2026-12-01', '2026-11-26', '2026-11-26T00:00:01Z'),
			lot('a', '2026-12-01', '2026-11-20', '2026-11-26T00:00:09Z'),
			lot('b2', '2026-12-01', '2026-11-26', '2026-11-26T00:00:01Z'),
		])
		expect(ordered.map((l) => l.id)).toEqual(['a', 'b', 'b2', 'c', 'd', 'e'])
	})
})

describe('todayInTokyo', () => {
	it('uses the Tokyo calendar date at 0:30 and 23:30 JST', () => {
		expect(todayInTokyo(new Date('2026-12-01T15:30:00Z'))).toBe('2026-12-02')
		expect(todayInTokyo(new Date('2026-12-02T14:30:00Z'))).toBe('2026-12-02')
		expect(todayInTokyo(new Date('2026-12-02T15:00:00Z'))).toBe('2026-12-03')
	})
})
