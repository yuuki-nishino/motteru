import type { CallRecord, Failure, RunResult, Suite } from './run-types'

// このファイルは純粋に保つ（tsconfig.worker.json でも型検査される）。

type Entry<S> = { record: CallRecord; score: S }

// 各 suite で、calls と scores は同じ順に積んである。caseId で引けるようにする。
function entriesOf<S>(run: RunResult, suite: Suite, scores: readonly S[]): Map<string, Entry<S>> {
	const entries = new Map<string, Entry<S>>()
	run.calls
		.filter((call) => call.suite === suite)
		.forEach((record, index) => {
			const score = scores[index]
			if (score !== undefined) entries.set(record.caseId, { record, score })
		})
	return entries
}

// primary の呼び出しがフォールバックを要るなら、同じ回の secondary の呼び出しに替える。費用、時間、トークンは両方を足す（どちらも払った）。
function mergeSuite<S>(suite: Suite, primary: RunResult, secondary: RunResult, pick: (run: RunResult) => S[], out: RunResult): void {
	const secondaryEntries = entriesOf(secondary, suite, pick(secondary))
	for (const [caseId, first] of entriesOf(primary, suite, pick(primary))) {
		const second = secondaryEntries.get(caseId)
		const [chosenRun, chosen] = first.record.fallback && second ? ([secondary, second] as const) : ([primary, first] as const)
		const paid = chosenRun === secondary ? [first.record, second?.record] : [first.record]
		const sum = (value: (call: CallRecord) => number) => paid.reduce((total, call) => total + (call ? value(call) : 0), 0)
		out.calls.push({
			...chosen.record,
			inputTokens: sum((c) => c.inputTokens),
			outputTokens: sum((c) => c.outputTokens),
			ms: sum((c) => c.ms),
			costUsd: sum((c) => c.costUsd),
			fallback: chosenRun === secondary,
		})
		pick(out).push(chosen.score)
		out.failures.push(...chosenRun.failures.filter((f: Failure) => f.suite === suite && f.caseId === caseId))
	}
}

type Ran<M> = { model: M; runs: readonly RunResult[] }

export function deriveChain<M>(id: string, primary: Ran<M>, secondary: Ran<M>): { id: string; primary: M; secondary: M; runs: RunResult[] } {
	const runs = primary.runs.map((primaryRun, index): RunResult => {
		const secondaryRun = secondary.runs[index]
		const out: RunResult = { text: [], receipt: [], expiry: [], calls: [], failures: [] }
		if (!secondaryRun) return out
		mergeSuite('text', primaryRun, secondaryRun, (run) => run.text, out)
		mergeSuite('receipt', primaryRun, secondaryRun, (run) => run.receipt, out)
		mergeSuite('expiry', primaryRun, secondaryRun, (run) => run.expiry, out)
		return out
	})
	return { id, primary: primary.model, secondary: secondary.model, runs }
}

// フォールバックした呼び出しの割合。失敗した呼び出しも数える。
export function fallbackRates(runs: readonly RunResult[]): Record<Suite | 'all', number | null> {
	const calls = runs.flatMap((run) => run.calls)
	const rate = (subset: readonly CallRecord[]) => (subset.length === 0 ? null : subset.filter((c) => c.fallback).length / subset.length)
	return {
		text: rate(calls.filter((c) => c.suite === 'text')),
		receipt: rate(calls.filter((c) => c.suite === 'receipt')),
		expiry: rate(calls.filter((c) => c.suite === 'expiry')),
		all: rate(calls),
	}
}
