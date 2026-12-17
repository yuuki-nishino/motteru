import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { todayInTokyo } from '../src/shared/stock'
import { type Dataset, loadDataset, readReceiptImage } from './dataset'
import { estimateExpiry } from './expiry-table'
import { deriveChain } from './chain'
import { apiKeyFor, FALLBACKS, fallbackLabel, findFallback, findModel, MODELS, type Model } from './models'
import { evalDir, reportsDir } from './paths'
import { expiryPrompt, type Prompt, receiptPrompt, textPrompt } from './prompts'
import { call } from './providers'
import {
	type CallRecord,
	type Failure,
	type ChainResult,
	type ModelResult,
	renderReport,
	type RunResult,
	type SkippedModel,
	type Suite,
} from './report'
import {
	callCostUsd,
	expiryRate,
	type ExpiryScore,
	type FallbackSuite,
	needsFallback,
	type ReceiptScore,
	scoreExpiry,
	scoreExpiryDate,
	scoreReceipt,
	scoreText,
	type TextScore,
} from './score'
import type { ExpiryCase, TextCase } from './schemas'
import type { ItemRef, Operation } from '../src/shared/proposal'

// API キーは eval/.env に書く（.gitignore 済み）。シェルの環境変数があれば、そちらが勝つ。
const envFile = path.join(evalDir, '.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

const USAGE = `使い方: npm run eval -- [--models a,b] [--runs 2] [--suite text,receipt,expiry] [--example]

  --models   使うモデルの id（eval/models.ts）。省略すると replay 以外の全部。API キーのないモデルはスキップする。
             フォールバックのチェーンの id（gpt-6-luna+gpt-6.1-terra など）も書ける。その2つのモデルを流して、チェーンの行も出す
  --runs     モデルごとの実行回数。既定 2
  --suite    text、receipt、expiry のうち流すもの。既定は全部
  --example  自分のデータがあっても example のデータを使う

結果は eval/reports/<日付>.md に書く。`

const SUITES: readonly Suite[] = ['text', 'receipt', 'expiry']

const { values } = parseArgs({
	options: {
		models: { type: 'string' },
		runs: { type: 'string', default: '2' },
		suite: { type: 'string', default: SUITES.join(',') },
		example: { type: 'boolean', default: false },
		help: { type: 'boolean', default: false },
	},
})

function fail(message: string): never {
	console.error(message)
	process.exit(1)
}

if (values.help) {
	console.log(USAGE)
	process.exit(0)
}

const runsPerModel = Number(values.runs)
if (!Number.isInteger(runsPerModel) || runsPerModel < 1) fail('--runs は 1 以上の整数')

const suites = (values.suite ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const unknownSuite = suites.find((s): s is string => !SUITES.includes(s as Suite))
if (unknownSuite || suites.length === 0) fail(`--suite は ${SUITES.join('、')} のどれか: ${unknownSuite ?? ''}`)
const selectedSuites = suites as Suite[]

const modelOrFail = (id: string): Model => findModel(id) ?? fail(`知らないモデル: ${id}（eval/models.ts にある id を使う）`)

const asked = values.models ? values.models.split(',').map((id) => id.trim()) : null
const requested: Model[] = [
	...new Map(
		(asked
			? asked.flatMap((id) => {
					const chain = findFallback(id)
					return chain ? [chain.primary, chain.secondary].map(modelOrFail) : [modelOrFail(id)]
				})
			: MODELS.filter((m) => m.vendor !== 'replay')
		).map((model) => [model.id, model]),
	).values(),
]

const skipped: SkippedModel[] = []
const runnable = requested.filter((model) => {
	if (apiKeyFor(model) !== null) return true
	skipped.push({ id: model.id, reason: `${model.vendor} の API キーの環境変数が未設定` })
	return false
})
if (runnable.length === 0) {
	for (const s of skipped) console.error(`スキップ：${s.id}（${s.reason}）`)
	fail('流せるモデルがない。API キーの環境変数を設定するか、--models replay で流す')
}

const dataset = await loadDataset({ useExample: values.example })
const knownItemIds: ReadonlySet<string> = new Set(dataset.master.map((item) => item.id))
const today = todayInTokyo(new Date())

// 失敗の一覧は人が読むので、UUID を品目名に置き換えて出す。
const itemNames = new Map(dataset.master.map((item) => [item.id, item.name]))
const refText = (ref: ItemRef): string =>
	ref.kind === 'existing' ? (itemNames.get(ref.itemId) ?? `不明な id ${ref.itemId}`) : `new:${ref.name}`
const withNames = (raw: string): string =>
	raw.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => itemNames.get(id) ?? id)

const describeOperation = (op: Operation): string => {
	switch (op.kind) {
		case 'restock':
			return `restock ${refText(op.item)} x${op.quantity}`
		case 'consume':
			return `consume ${refText(op.item)} ${'all' in op.amount ? 'all' : `x${op.amount.quantity}`}`
		case 'addToList':
			return `addToList ${refText(op.item)} ${op.quantity === null ? '' : `x${op.quantity}`}`.trim()
	}
}

type Attempt = { raw: string; record: CallRecord }

async function attempt(model: Model, suite: FallbackSuite, caseId: string, prompt: Prompt, image?: { base64: string; mime: string }): Promise<Attempt> {
	try {
		const result = await call(model, {
			caseId: `${suite}.${caseId}`,
			system: prompt.system,
			user: prompt.user,
			...(image ? { imageBase64: image.base64, mime: image.mime } : {}),
		})
		const costUsd = callCostUsd(model, result.inputTokens, result.outputTokens)
		return { raw: result.text, record: { suite, caseId, ok: true, inputTokens: result.inputTokens, outputTokens: result.outputTokens, ms: result.ms, costUsd, fallback: needsFallback(suite, result.text, knownItemIds) } }
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)
		return { raw: '', record: { suite, caseId, ok: false, error: message.slice(0, 200), inputTokens: 0, outputTokens: 0, ms: 0, costUsd: 0, fallback: true } }
	}
}

async function runText(model: Model, cases: readonly TextCase[], run: RunResult) {
	for (const c of cases) {
		const { raw, record } = await attempt(model, 'text', c.id, textPrompt(dataset.master, c.today, c.text))
		const score: TextScore = scoreText(c.expected.operations, raw)
		run.text.push(score)
		run.calls.push(record)
		if (record.ok && score.matched < score.union) {
			run.failures.push({ suite: 'text', caseId: c.id, expected: `「${c.text}」→ ${c.expected.operations.map(describeOperation).join(' / ') || '操作なし'}`, got: withNames(raw) })
		}
	}
}

async function runReceipts(model: Model, cases: Dataset['receipts'], run: RunResult, notes: Set<string>) {
	for (const c of cases) {
		const image = model.vendor === 'replay' ? undefined : await readReceiptImage(c.imagePath)
		if (model.vendor !== 'replay' && !image) {
			notes.add(`レシート ${c.name} は画像（${c.image}）がないので流さなかった`)
			continue
		}
		const { raw, record } = await attempt(model, 'receipt', c.name, receiptPrompt(dataset.master, c.today ?? today), image ?? undefined)
		const score: ReceiptScore = scoreReceipt(c.expected, raw)
		run.receipt.push(score)
		run.calls.push(record)
		if (record.ok && (score.matched < score.expected || score.matched < score.precisionBase)) {
			const expected = c.expected.map((l) => `${refText(l.item)} x${l.quantity}`).join(' / ')
			run.failures.push({ suite: 'receipt', caseId: c.name, expected, got: withNames(raw) })
		}
	}
}

const describeExpiry = (c: ExpiryCase) => `${c.itemName}（${c.categoryName}）購入 ${c.purchasedOn} → ${c.expectedExpiresOn ?? '期限なし'}`

async function runExpiry(model: Model, cases: readonly ExpiryCase[], run: RunResult) {
	for (const [index, c] of cases.entries()) {
		const caseId = String(index + 1)
		const { raw, record } = await attempt(model, 'expiry', caseId, expiryPrompt(c.itemName, c.categoryName, c.purchasedOn))
		const score: ExpiryScore = scoreExpiry(c.expectedExpiresOn, raw)
		run.expiry.push(score)
		run.calls.push(record)
		if (record.ok && !score.correct) run.failures.push({ suite: 'expiry', caseId, expected: describeExpiry(c), got: raw })
	}
}

const results: ModelResult[] = []
for (const model of runnable) {
	const result: ModelResult = { model, runs: [], notes: [] }
	const notes = new Set<string>()
	for (let n = 1; n <= runsPerModel; n += 1) {
		console.error(`${model.id}：実行 ${n}/${runsPerModel}`)
		const run: RunResult = { text: [], receipt: [], expiry: [], calls: [], failures: [] }
		if (selectedSuites.includes('text')) await runText(model, dataset.text, run)
		if (selectedSuites.includes('receipt')) {
			if (model.image) await runReceipts(model, dataset.receipts, run, notes)
			else notes.add('画像を受け取れないモデルなので、レシートは流さなかった')
		}
		if (selectedSuites.includes('expiry')) await runExpiry(model, dataset.expiry, run)
		result.runs.push(run)
	}
	result.notes = [...notes]
	results.push(result)
}

function buildChains(): ChainResult[] {
	const chains: ChainResult[] = []
	const ran = (id: string) => results.find((r) => r.model.id === id)
	for (const fallback of FALLBACKS) {
		const primary = ran(fallback.primary)
		const secondary = ran(fallback.secondary)
		const wanted = requested.some((m) => m.id === fallback.primary || m.id === fallback.secondary)
		if (primary && secondary) {
			chains.push(deriveChain(fallback.id, primary, secondary))
		} else if (wanted) {
			const missing = [fallback.primary, fallback.secondary].filter((id) => !ran(id))
			skipped.push({ id: fallbackLabel(fallback), reason: `${missing.join('、')} を流していないので、チェーンは組めない` })
		}
	}
	return chains
}

const chains = buildChains()

const tableScores = dataset.expiry.map((c) => ({
	correct: scoreExpiryDate(c.expectedExpiresOn, estimateExpiry({ name: c.itemName, categoryName: c.categoryName }, c.purchasedOn)),
}))
const tableFailures: Failure[] = dataset.expiry.flatMap((c, index) => {
	if (tableScores[index]?.correct) return []
	const got = estimateExpiry({ name: c.itemName, categoryName: c.categoryName }, c.purchasedOn)
	return [{ suite: 'expiry' as const, caseId: String(index + 1), expected: describeExpiry(c), got: String(got ?? '期限なし') }]
})

const report = renderReport({
	date: today,
	suites: selectedSuites,
	runsPerModel,
	results,
	chains,
	skipped,
	table: { rate: expiryRate(tableScores), failures: tableFailures, count: dataset.expiry.length },
	data: {
		masterFile: dataset.masterFile,
		textCases: dataset.text.length,
		receiptCases: dataset.receipts.length,
		expiryCases: dataset.expiry.length,
		usingExample: dataset.usingExample,
	},
})

await mkdir(reportsDir, { recursive: true })
// 同じ日に何度流しても前のレポートを消さないよう、東京の時刻まで名前に入れ、既にあれば書かない。
const clock = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(11, 19).replaceAll(':', '')
const file = path.join(reportsDir, `${today}-${clock}.md`)
await writeFile(file, report, { flag: 'wx' })
console.log(`レポートを ${path.relative(process.cwd(), file)} に書いた`)
