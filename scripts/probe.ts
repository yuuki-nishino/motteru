export {}
const baseUrl = process.env.BASE_URL
if (!baseUrl) throw new Error('BASE_URL is required')
const RUNS = 20
const ENDPOINTS = ['/api/me', '/api/household']

async function sessionCookie(): Promise<string> {
	if (process.env.PROBE_COOKIE) return process.env.PROBE_COOKIE
	const secret = process.env.E2E_LOGIN_SECRET
	if (!secret) throw new Error('set PROBE_COOKIE (motteru_session=...) or E2E_LOGIN_SECRET')
	const login = await fetch(`${baseUrl}/api/test/login`, {
		method: 'POST',
		headers: { 'x-e2e-login-secret': secret },
	})
	const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c?.startsWith('motteru_session='))
	if (!login.ok || !cookie) throw new Error(`test login failed: ${login.status}`)
	await fetch(`${baseUrl}/api/household`, {
		method: 'POST',
		headers: { cookie, 'content-type': 'application/json' },
		body: JSON.stringify({ name: 'probe' }),
	})
	return cookie
}

const percentile = (sorted: number[], p: number) =>
	sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? NaN

const cookie = await sessionCookie()
console.log(`BASE_URL=${baseUrl} runs=${RUNS}`)
console.log('endpoint'.padEnd(20), 'p50(ms)'.padStart(8), 'p95(ms)'.padStart(8), 'rows_read(max)'.padStart(15))
for (const path of ENDPOINTS) {
	const times: number[] = []
	const rows: number[] = []
	for (let i = 0; i < RUNS; i++) {
		const start = performance.now()
		const res = await fetch(`${baseUrl}${path}`, { headers: { cookie } })
		await res.arrayBuffer()
		times.push(performance.now() - start)
		if (!res.ok) throw new Error(`${path} returned ${res.status}`)
		const header = res.headers.get('x-d1-rows-read')
		if (header !== null) rows.push(Number(header))
	}
	times.sort((a, b) => a - b)
	console.log(
		path.padEnd(20),
		percentile(times, 50).toFixed(0).padStart(8),
		percentile(times, 95).toFixed(0).padStart(8),
		(rows.length ? String(Math.max(...rows)) : 'n/a').padStart(15),
	)
}
