import { describe, expect, it } from 'vitest'
import { deriveChain, fallbackRates } from '../eval/chain'
import type { CallRecord, RunResult } from '../eval/run-types'
import { expiryRate, type ExpiryScore, mean, spread } from '../eval/score'

const call = (caseId: string, costUsd: number, ms: number, fallback: boolean, ok = true): CallRecord => ({
	suite: 'expiry',
	caseId,
	ok,
	inputTokens: 10,
	outputTokens: 5,
	ms,
	costUsd,
	fallback,
})

const run = (calls: CallRecord[], correct: boolean[]): RunResult => ({
	text: [],
	receipt: [],
	expiry: correct.map((c): ExpiryScore => ({ parsed: true, correct: c })),
	calls,
	failures: [],
})

const result = (id: string, runs: RunResult[]) => ({ model: id, runs })

describe('fallback chain', () => {
	const primary = result('a', [
		run([call('1', 0.1, 100, false), call('2', 0.1, 100, true)], [true, false]),
		run([call('1', 0.1, 100, true), call('2', 0.1, 100, false)], [false, true]),
	])
	const secondary = result('b', [
		run([call('1', 1, 1000, false), call('2', 1, 1000, false)], [true, true]),
		run([call('1', 1, 1000, false), call('2', 1, 1000, false)], [true, false]),
	])
	const derived = deriveChain('a+b', primary, secondary)

	it('uses the secondary answer of the same run index only where the primary needs a fallback', () => {
		expect(derived.runs.map((r) => r.expiry.map((s) => s.correct))).toEqual([
			[true, true],
			[true, true],
		])
	})

	it('adds the primary cost, time and tokens to the secondary call that replaced it', () => {
		const [first] = derived.runs
		expect(first?.calls.map((c) => [c.caseId, c.costUsd, c.ms, c.inputTokens, c.fallback])).toEqual([
			['1', 0.1, 100, 10, false],
			['2', 1.1, 1100, 20, true],
		])
	})

	it('reports the share of calls that fell back, and keeps per-run results for the spread', () => {
		expect(fallbackRates(derived.runs).all).toBe(0.5)
		expect(fallbackRates(derived.runs).text).toBeNull()
		const perRun = derived.runs.map((r) => expiryRate(r.expiry))
		expect(perRun).toEqual([1, 1])
		expect(spread(perRun.flatMap((v) => (v === null ? [] : [v])))).toBe(0)
		expect(mean(derived.runs.flatMap((r) => r.calls.map((c) => c.costUsd)))).toBeCloseTo((0.1 + 1.1 + 1.1 + 0.1) / 4)
	})

	it('keeps a failed secondary call as a failed call', () => {
		const broken = result('b', [run([call('1', 0, 0, false, false), call('2', 1, 1000, false)], [false, true])])
		const failing = deriveChain('a+b', result('a', [run([call('1', 0, 0, true, false), call('2', 0.1, 100, false)], [false, true])]), broken)
		expect(failing.runs[0]?.calls[0]?.ok).toBe(false)
		expect(failing.runs[0]?.expiry[0]?.correct).toBe(false)
	})
})
