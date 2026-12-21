import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { JPY_PER_USD, TRANSCRIBE_MODEL, USD_PER_MINUTE_TRANSCRIBE } from '../../src/server/ai/model'
import { evalDir, reportsDir } from '../paths'
import {
	charErrors,
	DAYS_PER_MONTH,
	deviceLabel,
	latestPerSentence,
	monthlyMinutes,
	SECONDS_PER_USE,
	summarize,
	USES_PER_DAY,
	type VoiceRow,
} from './score'

const USAGE = `usage: npm run eval:voice -- [--env staging] [--db <database>] [--local] [--only <user agent の一部>] [--from <rows.json>]
  --only  user agent にこの文字を含む行だけを採点する（例：iPhone）
  既定は、ステージングの D1（motteru-staging）を wrangler で読む（SELECT だけ）。
  --from  wrangler d1 execute --json の出力、または行の配列を書いた JSON を読む（D1 に触らない）`

type Args = { env: string; db: string; target: '--remote' | '--local'; from: string | null; only: string | null }

function parseArgs(argv: string[]): Args {
	let env = 'staging'
	let db: string | null = null
	let target: Args['target'] = '--remote'
	let from: string | null = null
	let only: string | null = null
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		if (arg === '--env') env = argv[++i] ?? env
		else if (arg === '--db') db = argv[++i] ?? null
		else if (arg === '--local') target = '--local'
		else if (arg === '--from') from = argv[++i] ?? null
		else if (arg === '--only') only = argv[++i] ?? null
		else throw new Error(`unknown argument ${arg}\n${USAGE}`)
	}
	return { env, db: db ?? `motteru-${env}`, target, from, only }
}

const SELECT_RESULTS = `SELECT sentence_id, method, mode, attempt, transcript, latency_ms, audio_seconds, error, user_agent, created_at FROM lab_voice_result ORDER BY created_at`
const SELECT_USAGE = `SELECT COUNT(*) AS calls, COALESCE(SUM(cost_micro_yen), 0) AS cost_micro_yen FROM ai_usage WHERE kind = 'transcribe'`

function query<T>(args: Args, sql: string): T[] {
	// 読むだけ。SELECT 以外は渡さない。
	if (!/^\s*SELECT\b/iu.test(sql)) throw new Error('only SELECT is allowed')
	const flags = ['wrangler', 'd1', 'execute', args.db, '--config', 'wrangler.jsonc', args.target, '--json', '--command', sql, '--env', args.env]
	const stdout = execFileSync('npx', flags, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
	const parsed = JSON.parse(stdout.slice(stdout.indexOf('['))) as { results: T[]; success: boolean }[]
	const first = parsed[0]
	if (!first?.success) throw new Error(`wrangler d1 execute failed: ${stdout}`)
	return first.results
}

const dash = '—'
const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ')
const table = (header: readonly string[], rows: readonly (readonly string[])[]): string =>
	[`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n')
const percent = (value: number | null): string => (value === null ? dash : `${(value * 100).toFixed(1)}%`)
const seconds = (ms: number | null): string => (ms === null ? dash : `${(ms / 1000).toFixed(2)} 秒`)
const yen = (value: number): string => (value === 0 ? '¥0' : value < 10 ? `¥${value.toFixed(2)}` : `¥${Math.round(value)}`)

const MODE_LABEL = { concurrent: '同時（1回の発話を両方に）', sequential: '2回読み（1回ずつ別に）', mixed: '混在' } as const

const tokyo = (now: Date) => new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString()
const todayInTokyo = (now: Date) => tokyo(now).slice(0, 10)
const clockInTokyo = (now: Date) => tokyo(now).slice(11, 19).replaceAll(':', '')

type Sentence = { id: string; text: string }
type Usage = { calls: number; cost_micro_yen: number }

async function loadRows(args: Args): Promise<{ rows: VoiceRow[]; usage: Usage | null }> {
	if (args.from) {
		const raw = JSON.parse(await readFile(args.from, 'utf8')) as unknown
		const first = Array.isArray(raw) ? raw[0] : null
		const rows = first && typeof first === 'object' && 'results' in first ? (first as { results: VoiceRow[] }).results : (raw as VoiceRow[])
		return { rows, usage: null }
	}
	return { rows: query<VoiceRow>(args, SELECT_RESULTS), usage: query<Usage>(args, SELECT_USAGE)[0] ?? null }
}

export function renderReport(input: { rows: VoiceRow[]; sentences: Sentence[]; usage: Usage | null; source: string; now: Date }): string {
	const { rows, sentences, usage, source, now } = input
	const reference = new Map(sentences.map((s) => [s.id, s.text]))
	const summaries = summarize(rows, reference)
	const aiYenPerMinute = USD_PER_MINUTE_TRANSCRIBE * JPY_PER_USD
	const minutes = monthlyMinutes()

	const comparison = table(
		['端末', 'やり方', '取り方', '文数', '失敗（空・エラー）', 'CER', '文字になるまでの p95', '1分あたり', '月の見積もり'],
		summaries.map((s) => [
			s.device,
			s.method === 'browser' ? 'ブラウザの音声認識' : `AI（${TRANSCRIBE_MODEL}）`,
			MODE_LABEL[s.mode],
			`${s.sentences} / ${sentences.length}`,
			String(s.failures),
			percent(s.cer),
			seconds(s.p95Ms),
			s.method === 'ai' ? yen(aiYenPerMinute) : '¥0',
			s.method === 'ai' ? yen(aiYenPerMinute * minutes) : '¥0',
		]),
	)

	const latest = latestPerSentence(rows)
	const devices = [...new Set(latest.map((r) => deviceLabel(r.user_agent)))]
	const concurrency = devices.map((device) => {
		const mine = rows.filter((r) => deviceLabel(r.user_agent) === device)
		const errors = new Map<string, number>()
		for (const r of mine) if (r.error) errors.set(`${r.method}:${r.error}`, (errors.get(`${r.method}:${r.error}`) ?? 0) + 1)
		return [
			device,
			String(mine.filter((r) => r.mode === 'concurrent').length),
			String(mine.filter((r) => r.mode === 'sequential').length),
			[...errors].map(([k, v]) => `${k} ×${v}`).join('、') || dash,
		]
	})

	const perSentence = table(
		['文', '正解', 'ブラウザ', 'CER', 'AI', 'CER'],
		sentences.map((s) => {
			const fmt = (method: 'browser' | 'ai'): [string, string] => {
				const row = latest.find((r) => r.sentence_id === s.id && r.method === method)
				if (!row) return [dash, dash]
				const { errors, length } = charErrors(s.text, row.transcript)
				return [row.transcript || '（空）', length === 0 ? dash : percent(errors / length)]
			}
			const b = fmt('browser')
			const a = fmt('ai')
			return [s.id, s.text, b[0], b[1], a[0], a[1]]
		}),
	)

	const lines = [
		`# 音声の文字起こしの評価（PR9） ${todayInTokyo(now)} ${clockInTokyo(now)}`,
		'',
		`- 読んだ元：${source}。文${sentences.length}個、結果の行 ${rows.length} 行（読み直しは新しい行だけを採点）`,
		`- 費用の前提：${TRANSCRIBE_MODEL} は ${USD_PER_MINUTE_TRANSCRIBE} USD/分、${JPY_PER_USD} 円/USD。月は 1日${USES_PER_DAY}回 × ${SECONDS_PER_USE}秒 × ${DAYS_PER_MONTH}日 = ${minutes} 分`,
		...(usage ? [`- ステージングの ai_usage（transcribe）：${usage.calls} 回、実際の費用 ¥${(usage.cost_micro_yen / 1_000_000).toFixed(3)}`] : []),
		'',
		'## やり方ごとの結果',
		'',
		comparison,
		'',
		'## 同時に取れたか',
		'',
		table(['端末', '同時の行', '2回読みの行', 'エラー'], concurrency),
		'',
		'## 文ごと',
		'',
		perSentence,
		'',
		'## 数え方',
		'',
		'- CER：正規化した文字（コードポイント）の編集距離の合計 ÷ 正解の文字数の合計。正規化は `eval/voice/score.ts` の `normalize`（NFKC、漢数字を算用数字に、句読点・記号・空白を消す。かなと漢字の違いは直さない）。ブラウザも AI も正解も同じ関数を通す。',
		'- 時間（ブラウザ）：停止を押した、または発話が終わった時点から、最終の認識結果が出るまで。',
		'- 時間（AI）：停止を押してから、文字起こしが返るまで（アップロードと OpenAI の処理を含む）。',
		'- 端末の違いは user agent で分ける。',
	]
	return `${lines.join('\n')}\n`
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const args = parseArgs(process.argv.slice(2))
	const sentences = JSON.parse(await readFile(path.join(evalDir, 'voice', 'sentences.json'), 'utf8')) as Sentence[]
	const loaded = await loadRows(args)
	const { usage } = loaded
	const rows = args.only ? loaded.rows.filter((r) => r.user_agent.includes(args.only ?? '')) : loaded.rows
	if (rows.length === 0) {
		console.error('結果の行がまだない。試験の画面で読み上げてから流す。')
		process.exit(1)
	}
	const now = new Date()
	const report = renderReport({ rows, sentences, usage, source: args.from ?? `${args.db}（${args.target.slice(2)}）`, now })
	await mkdir(reportsDir, { recursive: true })
	const file = path.join(reportsDir, `${todayInTokyo(now)}-${clockInTokyo(now)}-voice.md`)
	await writeFile(file, report, { flag: 'wx' })
	console.log(`レポートを ${path.relative(process.cwd(), file)} に書いた`)
}
