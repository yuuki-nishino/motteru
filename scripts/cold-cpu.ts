import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { promisify } from 'node:util'

// ステージングの分離環境（isolate）が起動した直後の CPU 時間を測る。
// ラウンドごとに同じビルドを再デプロイして新しい isolate にし、固定の順で API を2回ずつ呼ぶ（1回目が cold、2回目が warm）。
// CPU 時間は `wrangler tail` の cpuTime。各リクエストに ?cc=<id> を付けて、tail のイベントと突き合わせる。
// 使い方: npm run cold-cpu -- --label baseline --rounds 5 [--out report.json] [--no-deploy]
// E2E_LOGIN_SECRET を環境変数で渡す（`set -a; . ./.dev.vars.staging; set +a`）。値は出力しない。

const run = promisify(execFile)
const WRANGLER = 'node_modules/.bin/wrangler'
const STAGING_NAME = 'motteru-staging'
const baseUrl = process.env.BASE_URL ?? 'https://motteru-staging.24no-yuuki.workers.dev'
const secret = process.env.E2E_LOGIN_SECRET
if (!secret) throw new Error('set E2E_LOGIN_SECRET')

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const option = (name: string, fallback: string) => {
	const at = args.indexOf(`--${name}`)
	return at === -1 ? fallback : (args[at + 1] ?? fallback)
}
const label = option('label', 'run')
const ROUNDS = Number(option('rounds', '5'))
const outFile = option('out', '')
const GAP_MS = Number(option('gap', '1500'))
const SETTLE_MS = Number(option('settle', '30000')) // デプロイのあと、古いバージョンの isolate がリクエストを受けなくなるまで待つ
const MAX_ATTEMPTS = Number(option('attempts', '4'))
const runId = Math.random().toString(36).slice(2, 8)

const SEED_SUBJECT = 'cold-cpu'
const SEED_ITEMS = 70
const FOODS = [
	'牛乳', '卵', '食パン', '豆腐', '納豆', 'ヨーグルト', 'バター', 'チーズ', '鶏むね肉', '豚こま肉',
	'ひき肉', '鮭の切り身', 'ベーコン', 'ハム', 'ウインナー', 'キャベツ', '玉ねぎ', 'にんじん', 'じゃがいも', 'トマト',
	'きゅうり', 'ほうれん草', 'ねぎ', 'もやし', 'しいたけ', 'ピーマン', 'なす', 'レタス', 'バナナ', 'りんご',
	'みかん', '米', 'パスタ', 'うどん', 'そば', '小麦粉', '砂糖', '塩', '醤油', 'みりん',
	'味噌', '酢', 'サラダ油', 'ごま油', 'マヨネーズ', 'ケチャップ', 'カレールウ', 'コンソメ', 'だしの素', 'こしょう',
	'ツナ缶', 'トマト缶', 'のり', '鰹節', '冷凍餃子', '冷凍うどん', 'アイス', 'お茶', 'コーヒー', 'ティーバッグ',
	'ティッシュ', 'トイレットペーパー', '食器用洗剤', 'ラップ', 'ゴミ袋', 'シャンプー', '歯磨き粉', '洗濯洗剤', 'キッチンペーパー', 'アルミホイル',
]
const HOT = 5

type Json = Record<string, unknown>

async function api(path: string, init: { cookie?: string; method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
	const res = await fetch(`${baseUrl}${path}`, {
		method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
		headers: {
			...(init.cookie ? { cookie: init.cookie } : {}),
			...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
			...init.headers,
		},
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
	})
	return { res, status: res.status, json: (await res.json().catch(() => null)) as Json | null }
}

async function login(): Promise<string> {
	const res = await fetch(`${baseUrl}/api/test/login`, {
		method: 'POST',
		headers: { 'x-e2e-login-secret': secret as string, 'content-type': 'application/json' },
		body: JSON.stringify({ subject: SEED_SUBJECT }),
	})
	const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c?.startsWith('motteru_session='))
	if (!res.ok || !cookie) throw new Error(`test login failed: ${res.status}`)
	return cookie
}

type Item = { id: string; name: string }

async function inventory(cookie: string) {
	const { json } = await api('/api/inventory', { cookie })
	return json as { items: Item[]; categories: { id: string }[] }
}

// 固定の世帯（品目70件、ロット約140、リスト12件）。あれば使い回す。
async function seed(cookie: string): Promise<Item[]> {
	const me = (await api('/api/me', { cookie })).json
	if (me?.kind === 'needsHousehold') await api('/api/household', { cookie, body: { name: 'cold-cpu' } })
	let inv = await inventory(cookie)
	if (inv.items.length < SEED_ITEMS) {
		const have = new Set(inv.items.map((i) => i.name))
		const missing = FOODS.slice(0, SEED_ITEMS).filter((name) => !have.has(name))
		for (const [n, name] of missing.entries()) {
			const res = await api('/api/items', {
				cookie,
				body: { name, unit: '個', categoryId: inv.categories[n % inv.categories.length]?.id, usualStoreId: null, minQuantity: n % 3 === 0 ? 2 : null },
			})
			if (res.status !== 200 && res.status !== 201) throw new Error(`seeding item ${name} returned ${res.status}`)
		}
		inv = await inventory(cookie)
		const lots = inv.items.flatMap((item, n) =>
			Array.from({ length: 1 + (n % 3) }, (_, k) => ({ itemId: item.id, quantity: n < HOT ? 300 : 1 + ((n + k) % 4), day: 1 + ((n * 7 + k * 11) % 28) })),
		)
		for (const job of lots) {
			const res = await api('/api/stock/restock', {
				cookie,
				body: { requestId: crypto.randomUUID(), itemId: job.itemId, quantity: job.quantity, expiresOn: job.day % 5 === 0 ? null : `2027-02-${String(job.day).padStart(2, '0')}` },
			})
			if (res.status !== 200) throw new Error(`seeding lot returned ${res.status}`)
		}
		const listed = inv.items.slice(HOT).filter((_, n) => n % 5 === 0).slice(0, 12)
		const res = await api('/api/shopping', { cookie, body: { lines: listed.map((item) => ({ itemId: item.id, quantity: 2 })) } })
		if (res.status !== 200) throw new Error(`seeding the shopping list returned ${res.status}`)
		console.log(`seeded ${inv.items.length} items, ${lots.length} lots, ${listed.length} list entries`)
	}
	return inv.items
}

// ---- tail ----

type TailEvent = { cc: string; cpuTime: number; wallTime: number; outcome: string; version: string }

class Tail {
	readonly events = new Map<string, TailEvent>()
	private child: ChildProcess
	private buffer = ''
	constructor() {
		this.child = spawn(WRANGLER, ['tail', '--config', 'wrangler.jsonc', '--env', 'staging', '--format', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] })
		this.child.stdout?.on('data', (chunk: Buffer) => this.feed(chunk.toString()))
	}
	// pretty print された JSON が続けて流れてくるので、波括弧の対応で切り出す。
	private feed(text: string) {
		this.buffer += text
		let depth = 0
		let inString = false
		let start = -1
		let consumed = 0
		for (let i = 0; i < this.buffer.length; i++) {
			const ch = this.buffer[i]
			if (inString) {
				if (ch === '\\') i++
				else if (ch === '"') inString = false
			} else if (ch === '"') inString = true
			else if (ch === '{') {
				if (depth === 0) start = i
				depth++
			} else if (ch === '}' && depth > 0 && --depth === 0) {
				this.accept(this.buffer.slice(start, i + 1))
				consumed = i + 1
			}
		}
		this.buffer = this.buffer.slice(consumed)
	}
	private accept(raw: string) {
		try {
			const event = JSON.parse(raw)
			const url = event?.event?.request?.url
			if (typeof url !== 'string') return
			const cc = new URL(url).searchParams.get('cc')
			if (!cc) return
			this.events.set(cc, {
				cc,
				cpuTime: event.cpuTime,
				wallTime: event.wallTime,
				outcome: event.outcome,
				version: event.scriptVersion?.id ?? '',
			})
		} catch {
			// 壊れた断片は捨てる。カバレッジに数字が出る。
		}
	}
	async waitFor(cc: string, ms: number): Promise<TailEvent | undefined> {
		const until = Date.now() + ms
		while (Date.now() < until) {
			const found = this.events.get(cc)
			if (found) return found
			await new Promise((r) => setTimeout(r, 200))
		}
		return this.events.get(cc)
	}
	stop() {
		this.child.kill('SIGTERM')
	}
}

// ---- deploy ----

function assertStagingBuild() {
	const config = JSON.parse(readFileSync('dist/motteru/wrangler.json', 'utf8')) as { name?: string }
	if (config.name !== STAGING_NAME) throw new Error(`dist targets ${config.name}, not ${STAGING_NAME}. Run: CLOUDFLARE_ENV=staging npm run build`)
}

const startupMs: number[] = []

async function deploy(): Promise<string> {
	assertStagingBuild()
	const { stdout, stderr } = await run(WRANGLER, ['deploy'], { maxBuffer: 10_000_000 })
	const out = `${stdout}\n${stderr}`
	const startup = /Worker Startup Time:\s*(\d+)\s*ms/i.exec(out)?.[1]
	if (startup) startupMs.push(Number(startup))
	const version = /Current Version ID:\s*([0-9a-f-]{36})/i.exec(out)?.[1]
	if (!version) throw new Error('could not read the deployed version id')
	if (!out.includes(STAGING_NAME)) throw new Error('wrangler deploy did not mention the staging worker')
	return version
}

// ---- measurement ----

type Step = { name: string; call: (n: number) => { path: string; method?: string; body?: unknown; headers?: Record<string, string> } }
type Sample = { step: string; phase: 'cold' | 'warm'; round: number; cpu: number | null; wall: number | null; status: number; version: string | null; fresh: boolean; ms: number }

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')

function buildSteps(items: Item[]): Step[] {
	const [a, b, c, d, e] = items.slice(0, HOT).map((i) => i.id)
	const reply = JSON.stringify({
		operations: [
			{ kind: 'restock', item: { kind: 'existing', itemId: a }, quantity: 2, expiresOn: '2027-01-15' },
			{ kind: 'consume', item: { kind: 'existing', itemId: b }, amount: { quantity: 1 } },
			{ kind: 'consume', item: { kind: 'existing', itemId: c }, amount: { quantity: 2 } },
			{ kind: 'restock', item: { kind: 'existing', itemId: d }, quantity: 3, expiresOn: null },
			{ kind: 'addToList', item: { kind: 'existing', itemId: e }, quantity: 1 },
		],
	})
	const e2e = { 'x-e2e-login-secret': secret as string, 'x-e2e-ai-reply': b64(reply) }
	const applyBody = () => ({
		requestId: crypto.randomUUID(),
		source: 'text',
		newItems: [],
		operations: [
			{ kind: 'restock', item: { kind: 'existing', itemId: a }, quantity: 2, expiresOn: '2027-01-15' },
			{ kind: 'consume', itemId: b, amount: { quantity: 1 } },
			{ kind: 'consume', itemId: c, amount: { quantity: 2 } },
			{ kind: 'restock', item: { kind: 'existing', itemId: d }, quantity: 3, expiresOn: null },
			{ kind: 'addToList', item: { kind: 'existing', itemId: e }, quantity: 1 },
		],
	})
	return [
		{ name: 'GET /api/me', call: () => ({ path: '/api/me' }) },
		{ name: 'GET /api/home', call: () => ({ path: '/api/home' }) },
		{ name: 'GET /api/inventory', call: () => ({ path: '/api/inventory' }) },
		{ name: 'GET /api/shopping', call: () => ({ path: '/api/shopping' }) },
		{ name: 'POST /api/proposals/text', call: () => ({ path: '/api/proposals/text', method: 'POST', body: { text: '牛乳を2本買った。卵を1パック使った。ほうれん草を使い切った。' }, headers: e2e }) },
		{ name: 'POST /api/proposals/apply', call: () => ({ path: '/api/proposals/apply', method: 'POST', body: applyBody() }) },
	]
}

let seq = 0

async function round(n: number, cookie: string, steps: Step[], tail: Tail, deployed: string | null): Promise<Sample[]> {
	const pending: { cc: string; sample: Sample }[] = []
	for (const step of steps) {
		for (const phase of ['cold', 'warm'] as const) {
			const cc = `${runId}-${seq++}`
			const spec = step.call(n)
			await new Promise((r) => setTimeout(r, GAP_MS))
			const start = performance.now()
			const res = await api(`${spec.path}?cc=${cc}`, { cookie, method: spec.method, body: spec.body, headers: spec.headers })
			const ms = performance.now() - start
			pending.push({ cc, sample: { step: step.name, phase, round: n, cpu: null, wall: null, status: res.status, version: null, fresh: true, ms } })
		}
	}
	for (const { cc, sample } of pending) {
		const event = await tail.waitFor(cc, 15_000)
		if (event) Object.assign(sample, { cpu: event.cpuTime, wall: event.wallTime, version: event.version })
	}
	const samples = pending.map((p) => p.sample)
	if (deployed) {
		const stale = samples.filter((s) => s.version !== null && s.version !== deployed)
		for (const s of stale) s.fresh = false
		if (stale.length) console.warn(`round ${n}: ${stale.length} requests ran on an older version (not a fresh isolate)`)
	}
	return samples
}

const median = (xs: number[]) => {
	const s = [...xs].sort((x, y) => x - y)
	const mid = Math.floor(s.length / 2)
	return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2
}

function report(samples: Sample[], expectedPerRound: number) {
	const unusable = (s: Sample) => s.cpu === null || !s.fresh
	const cell = (xs: number[]) => (xs.length ? `${median(xs)} / ${Math.max(...xs)}` : 'n/a')
	console.log(`\n${label}: ${ROUNDS} rounds, base ${baseUrl}, cpuTime in ms (median / max)`)
	console.log('route'.padEnd(28), 'cold'.padStart(10), 'warm'.padStart(10), 'n(cold/warm)'.padStart(14), 'cold values')
	for (const name of [...new Set(samples.map((s) => s.step))]) {
		const pick = (phase: string) => samples.filter((s) => s.step === name && s.phase === phase && !unusable(s)).map((s) => s.cpu as number)
		const cold = pick('cold')
		const warm = pick('warm')
		console.log(name.padEnd(28), cell(cold).padStart(10), cell(warm).padStart(10), `${cold.length}/${warm.length}`.padStart(14), cold.join(','))
	}
	const total = samples.length
	const matched = samples.filter((s) => s.cpu !== null).length
	const stale = samples.filter((s) => !s.fresh).length
	const bad = samples.filter((s) => s.status !== 200).length
	if (startupMs.length) console.log(`worker startup time at deploy (ms): median ${median(startupMs)}, max ${Math.max(...startupMs)}, n ${startupMs.length}`)
	console.log(`tail coverage ${matched}/${total} (${((100 * matched) / total).toFixed(0)}%), old-version ${stale}, non-200 responses ${bad}, expected ${expectedPerRound}/round`)
}

async function main() {
	const cookie = await login()
	const items = await seed(cookie)
	const all6 = buildSteps(items)
	const steps = option('order', '0,1,2,3,4,5').split(',').map((i) => all6[Number(i)] as Step) // 例: --order 0,2,1,3,4,5 で home と inventory を入れ替える
	const tail = new Tail()
	try {
		// tail は接続しても数十秒は取りこぼすので、続けて4回拾えるまで待つ。
		let streak = 0
		for (let i = 0; i < 60 && streak < 6; i++) {
			const cc = `${runId}-ready-${i}`
			await api(`/api/me?cc=${cc}`, { cookie })
			streak = (await tail.waitFor(cc, 2000)) ? streak + 1 : 0
			await new Promise((r) => setTimeout(r, 1000))
		}
		if (streak < 6) throw new Error('wrangler tail did not connect')
		const all: Sample[] = []
		const everyAttempt: Sample[] = []
		let discarded = 0
		for (let n = 1; n <= ROUNDS; n++) {
			for (let attempt = 1; ; attempt++) {
				let deployed: string | null = null
				if (!flag('no-deploy')) {
					deployed = await deploy()
					await new Promise((r) => setTimeout(r, SETTLE_MS))
				}
				const samples = await round(n, cookie, steps, tail, deployed)
				everyAttempt.push(...samples.map((s) => ({ ...s, round: n * 10 + attempt })))
				const complete = samples.every((s) => s.cpu !== null && s.fresh)
				if (complete || attempt === MAX_ATTEMPTS) {
					all.push(...samples)
					break
				}
				discarded++
				const missing = samples.filter((s) => s.cpu === null).map((s) => `${s.step.split(' ')[1]}:${s.phase}`)
				console.warn(`round ${n} attempt ${attempt}: tail events missing [${missing.join(' ')}], ${samples.filter((s) => !s.fresh).length} on an older version; redoing`)
			}
			console.log(`round ${n}/${ROUNDS} done`)
		}
		console.log(`discarded rounds: ${discarded}`)
		report(all, steps.length * 2)
		if (outFile) writeFileSync(outFile, JSON.stringify({ label, runId, rounds: ROUNDS, samples: all, everyAttempt }, null, 1))
	} finally {
		tail.stop()
	}
}

await main()
