import { type Model, fallbackLabel } from './models'
import { fallbackRates } from './chain'
import type { CallRecord, Failure, RunResult, Suite } from './run-types'

export type { CallRecord, Failure, RunResult, Suite } from './run-types'
import {
	DAYS_PER_MONTH,
	expiryRate,
	JPY_PER_USD,
	mean,
	monthlyCostUsd,
	nameAccuracy,
	operationAccuracy,
	percentile95,
	RECEIPT_CALLS_PER_MONTH,
	RECEIPTS_PER_WEEK,
	receiptPrecision,
	receiptRecall,
	type ExpiryScore,
	type ReceiptScore,
	spread,
	TEXT_CALLS_PER_MONTH,
	TEXT_INPUTS_PER_DAY,
	type TextScore,
} from './score'

export type ModelResult = { model: Model; runs: RunResult[]; notes: string[] }

export type ChainResult = { id: string; primary: Model; secondary: Model; runs: RunResult[] }

export type SkippedModel = { id: string; reason: string }

export type ReportInput = {
	date: string
	suites: readonly Suite[]
	runsPerModel: number
	results: readonly ModelResult[]
	chains: readonly ChainResult[]
	skipped: readonly SkippedModel[]
	table: { rate: number | null; failures: Failure[]; count: number }
	data: { masterFile: string; textCases: number; receiptCases: number; expiryCases: number; usingExample: boolean }
}

const dash = '—'

const percent = (value: number | null): string => (value === null ? dash : `${(value * 100).toFixed(1)}%`)

const points = (value: number | null): string => (value === null ? dash : `${(value * 100).toFixed(1)} pt`)

const yen = (usd: number | null): string => {
	if (usd === null) return dash
	const value = usd * JPY_PER_USD
	return value < 10 ? `¥${value.toFixed(3)}` : `¥${Math.round(value).toLocaleString('en-US')}`
}

const seconds = (ms: number | null): string => (ms === null ? dash : `${(ms / 1000).toFixed(2)} 秒`)

const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

const table = (header: readonly string[], rows: readonly (readonly string[])[]): string =>
	[`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n')

type Metrics = {
	operation: number | null
	name: number | null
	expiry: number | null
	recall: number | null
	precision: number | null
}

const metricsOf = (run: RunResult): Metrics => ({
	operation: operationAccuracy(run.text),
	name: nameAccuracy([...run.text, ...run.receipt]),
	expiry: expiryRate(run.expiry),
	recall: receiptRecall(run.receipt),
	precision: receiptPrecision(run.receipt),
})

const present = (values: readonly (number | null)[]): number[] => values.filter((v): v is number => v !== null)

const meanOf = (values: readonly (number | null)[]): number | null => mean(present(values))

const spreadOf = (values: readonly (number | null)[]): number | null => spread(present(values))

export type ModelSummary = {
	operation: number | null
	name: number | null
	expiry: number | null
	recall: number | null
	precision: number | null
	spreads: Pick<Metrics, 'operation' | 'name' | 'expiry'> & { runs: number }
	textCallUsd: number | null
	receiptCallUsd: number | null
	expiryCallUsd: number | null
	monthlyUsd: number | null
	receiptMissing: boolean
	p95: Record<Suite, number | null>
}

export function summarize(result: { runs: readonly RunResult[] }): ModelSummary {
	const perRun = result.runs.map(metricsOf)
	const pick = (key: keyof Metrics) => perRun.map((m) => m[key])
	const calls = result.runs.flatMap((run) => run.calls).filter((call) => call.ok)
	const of = (suite: Suite) => calls.filter((call) => call.suite === suite)
	const costOf = (suite: Suite) => mean(of(suite).map((call) => call.costUsd))
	const textCallUsd = costOf('text')
	const receiptCallUsd = costOf('receipt')
	const monthlyUsd = textCallUsd === null ? null : monthlyCostUsd(textCallUsd, receiptCallUsd ?? 0)
	return {
		operation: meanOf(pick('operation')),
		name: meanOf(pick('name')),
		expiry: meanOf(pick('expiry')),
		recall: meanOf(pick('recall')),
		precision: meanOf(pick('precision')),
		spreads: {
			operation: spreadOf(pick('operation')),
			name: spreadOf(pick('name')),
			expiry: spreadOf(pick('expiry')),
			runs: result.runs.length,
		},
		textCallUsd,
		receiptCallUsd,
		expiryCallUsd: costOf('expiry'),
		monthlyUsd,
		receiptMissing: receiptCallUsd === null,
		p95: {
			text: percentile95(of('text').map((c) => c.ms)),
			receipt: percentile95(of('receipt').map((c) => c.ms)),
			expiry: percentile95(of('expiry').map((c) => c.ms)),
		},
	}
}

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)

export function renderReport(input: ReportInput): string {
	const chainRows = input.chains.map((chain) => ({ id: fallbackLabel({ primary: chain.primary.id, secondary: chain.secondary.id }), runs: chain.runs, fallback: fallbackRates(chain.runs) }))
	const summaries = [
		...input.results.map((result) => ({ id: result.model.id, runs: result.runs, fallback: null })),
		...chainRows,
	].map((row) => ({ row, summary: summarize(row) }))
	const out: string[] = []

	out.push(`# AI の評価 ${input.date}`, '')
	out.push(
		`- データ：文章 ${input.data.textCases} 件、レシート ${input.data.receiptCases} 枚、期限 ${input.data.expiryCases} 件。品目マスタは \`${input.data.masterFile}\``,
		`- 実行：モデルごとに ${input.runsPerModel} 回（suite: ${input.suites.join('、')}）`,
	)
	if (input.data.usingExample) {
		out.push('- **これは example のデータでの実行。精度の数字に意味はない。判断には、自分のデータ（文章50、レシート20、品目マスタ）で流し直した結果を使う。**')
	}
	for (const skipped of input.skipped) out.push(`- スキップ：${skipped.id}（${skipped.reason}）`)
	out.push('')

	out.push('## D2 の表', '')
	out.push(
		table(
			['モデル', '操作の正解率', '名寄せの正解率', '期限 ±2日の率', '1回の費用', '月の費用の見積もり', 'フォールバック率'],
			summaries.map(({ row, summary }) => [
				row.id,
				percent(summary.operation),
				percent(summary.name),
				percent(summary.expiry),
				yen(summary.textCallUsd),
				`${yen(summary.monthlyUsd)}${summary.receiptMissing ? '（レシートを含まない）' : ''}`,
				percent(row.fallback?.all ?? null),
			]),
		),
		'',
	)
	out.push(
		`- 正解率は、${input.runsPerModel} 回の実行の平均。操作の正解率と名寄せの正解率は文章、期限の率は期限だけを聞いた結果。名寄せの正解率には文章とレシートの両方を入れている。`,
		'- 1回の費用は、文章1回あたりの平均（円）。',
		'- フォールバック率は、チェーンの行だけ。primary の応答が使えず secondary に替えた呼び出しの割合（文章、レシート、期限の全部）。チェーンの費用には、替えた呼び出しの primary と secondary の両方を入れてある。',
		'',
	)

	out.push('## 同じモデルで流し直したときのばらつき', '')
	out.push(
		table(
			['モデル', '実行回数', '操作の正解率の幅', '名寄せの正解率の幅', '期限 ±2日の率の幅'],
			summaries.map(({ row, summary }) => [
				row.id,
				String(summary.spreads.runs),
				points(summary.spreads.operation),
				points(summary.spreads.name),
				points(summary.spreads.expiry),
			]),
		),
		'',
		'幅は、実行ごとの値の最大と最小の差。実行回数が 1 回だと幅は 0 になり、ばらつきは測れていない。',
		'',
	)

	out.push('## レシート', '')
	out.push(
		table(
			['モデル', '品目の再現率', '品目の適合率'],
			summaries.map(({ row, summary }) => [row.id, percent(summary.recall), percent(summary.precision)]),
		),
		'',
		'再現率は、期待の行のうち（品目の指し方、個数）が合った割合。適合率は、答えの行のうち合った割合。',
		'',
	)

	out.push('## 期限の推定：目安日数の表（a）と AI に聞く（b）', '')
	out.push(
		table(
			['やり方', '±2日の率', '1回の費用'],
			[
				['(a) 目安日数の表（AI なし）', percent(input.table.rate), yen(0)],
				...summaries.map(({ row, summary }) => [`(b) ${row.id}`, percent(summary.expiry), yen(summary.expiryCallUsd)]),
			],
		),
		'',
		`期限のケースは ${input.table.count} 件。(b) の費用は、期限だけを聞く1回の呼び出し。文章の案は expiresOn を含むので、文章の呼び出しの中で (b) をやるなら追加の呼び出しはいらない。`,
		'',
	)

	out.push('## 応答時間（p95）', '')
	out.push(
		table(
			['モデル', '文章', 'レシート', '期限'],
			summaries.map(({ row, summary }) => [
				row.id,
				seconds(summary.p95.text),
				seconds(summary.p95.receipt),
				seconds(summary.p95.expiry),
			]),
		),
		'',
		'p95 は、成功した呼び出しの時間を小さい順に並べた 95% の位置（nearest-rank）。呼び出しが 20 回に満たないと、最も遅い1回に近い値になる。',
		'',
	)

	if (chainRows.length > 0) {
		out.push('## フォールバック', '')
		out.push(
			table(
				['チェーン', '文章', 'レシート', '期限', '全体'],
				chainRows.map((row) => [row.id, percent(row.fallback.text), percent(row.fallback.receipt), percent(row.fallback.expiry), percent(row.fallback.all)]),
			),
			'',
			'割合は、primary の呼び出しのうち secondary に替えた分。替える条件は、応答が（呼び出しの失敗を含めて）スキーマに合わない、または文章とレシートで既存の品目の itemId が品目マスタにない（new は見ない）。',
			'チェーンの結果は、primary と secondary を同じ回数ずつ流した結果から組み立てた。追加の API 呼び出しはしていない。替えた呼び出しは、同じ回の secondary の応答と採点を使い、費用、時間、トークンは primary と secondary を足す。',
			'',
		)
	}

	out.push('## モデルと単価', '')
	out.push(
		table(
			['モデル', '会社', 'API のモデル名', '入力 USD/100万トークン', '出力 USD/100万トークン', '単価を確かめた日', '料金ページ'],
			input.results.map(({ model }) => [
				model.id,
				model.vendor,
				model.apiModel,
				String(model.usdPerMTokIn),
				String(model.usdPerMTokOut),
				isDate(model.pricedOn) ? model.pricedOn : `${model.pricedOn}（未確認の値）`,
				model.pricingUrl,
			]),
		),
		'',
	)

	out.push('## 費用の計算', '')
	out.push(
		'- 1回の費用（USD）= 入力トークン数 ÷ 100万 × 入力単価 + 出力トークン数 ÷ 100万 × 出力単価。トークン数は、API の応答の usage の値をそのまま使う（考える過程のトークンを含むモデルは、その分も出力に入る）。',
		`- 円 = USD × ${JPY_PER_USD}。**${JPY_PER_USD} 円/USD は仮の為替レート**（\`eval/score.ts\` の \`JPY_PER_USD\`）。`,
		`- 月の費用 = 文章 ${TEXT_CALLS_PER_MONTH} 回 × 文章1回の平均費用 + レシート ${RECEIPT_CALLS_PER_MONTH} 枚 × レシート1枚の平均費用。`,
		`- 前提（仮）：文章は1日 ${TEXT_INPUTS_PER_DAY} 回 × ${DAYS_PER_MONTH} 日 = ${TEXT_CALLS_PER_MONTH} 回。レシートは週 ${RECEIPTS_PER_WEEK} 枚 × 52 ÷ 12 週 = ${RECEIPT_CALLS_PER_MONTH} 枚。`,
		'- 期限だけを聞く呼び出しと、確認画面での直し、リトライは月の費用に入れていない。',
		'',
	)

	const failureBlocks = summaries.flatMap(({ row }) =>
		row.runs.map((run, index) => ({ id: row.id, run: index + 1, failures: run.failures, calls: run.calls })),
	)
	out.push('## 間違えたケース', '')
	out.push(`<details><summary>(a) 目安日数の表：${input.table.failures.length} 件</summary>`, '')
	for (const failure of input.table.failures) out.push(failureLine(failure))
	if (input.table.failures.length === 0) out.push('なし')
	out.push('', '</details>', '')
	for (const block of failureBlocks) {
		out.push(`<details><summary>${block.id} 実行 ${block.run}：${block.failures.length} 件</summary>`, '')
		for (const failure of block.failures) out.push(failureLine(failure))
		for (const call of block.calls.filter((c) => !c.ok)) out.push(`- ${call.suite}/${call.caseId}：呼び出しに失敗：${call.error ?? ''}`)
		if (block.failures.length === 0) out.push('なし')
		out.push('', '</details>', '')
	}

	const notes = input.results.flatMap((result) => result.notes.map((note) => `- ${result.model.id}：${note}`))
	if (notes.length > 0) out.push('## 補足', '', ...notes, '')

	return `${out.join('\n').trimEnd()}\n`
}

const failureLine = (failure: Failure): string =>
	`- ${failure.suite}/${failure.caseId}\n  - 期待：${oneLine(failure.expected)}\n  - 実際：${oneLine(failure.got)}`

const oneLine = (text: string): string => `\`${text.replaceAll('\n', ' ').replaceAll('`', "'").slice(0, 400)}\``
