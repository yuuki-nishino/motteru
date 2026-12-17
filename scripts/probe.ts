export {}
const baseUrl = process.env.BASE_URL
if (!baseUrl) throw new Error('BASE_URL is required')
const RUNS = 20
const ENDPOINTS = ['/api/me', '/api/household', '/api/inventory', '/api/home', '/api/shopping']
const SEED_ITEMS = 200
const SEED_LOTS_PER_ITEM = (n: number) => (n < 100 ? 3 : 2)

const loginHeaders = (): Record<string, string> => {
	const secret = process.env.E2E_LOGIN_SECRET
	if (!secret) throw new Error('set E2E_LOGIN_SECRET')
	return { 'x-e2e-login-secret': secret }
}

async function testLoginCookie(): Promise<string> {
	const login = await fetch(`${baseUrl}/api/test/login`, { method: 'POST', headers: loginHeaders() })
	const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c?.startsWith('motteru_session='))
	if (!login.ok || !cookie) throw new Error(`test login failed: ${login.status}`)
	return cookie
}

async function sessionCookie(): Promise<string> {
	if (process.env.PROBE_COOKIE) return process.env.PROBE_COOKIE
	if (!process.env.E2E_LOGIN_SECRET) throw new Error('set PROBE_COOKIE (motteru_session=...) or E2E_LOGIN_SECRET')
	const cookie = await testLoginCookie()
	await fetch(`${baseUrl}/api/household`, {
		method: 'POST',
		headers: { cookie, 'content-type': 'application/json' },
		body: JSON.stringify({ name: 'probe' }),
	})
	await seedItems(cookie)
	await seedLots(cookie)
	await seedShopping(cookie)
	seeded = true
	return cookie
}

let seeded = false

const jsonHeaders = (cookie: string) => ({ cookie, 'content-type': 'application/json' })

async function seedLots(cookie: string) {
	const headers = jsonHeaders(cookie)
	const inventory = (await (await fetch(`${baseUrl}/api/inventory`, { headers })).json()) as { items: { id: string }[] }
	const jobs = inventory.items.flatMap((item, n) =>
		Array.from({ length: SEED_LOTS_PER_ITEM(n) }, (_, k) => ({ itemId: item.id, quantity: 1 + ((n + k) % 4), day: 1 + ((n * 7 + k * 11) % 28) })),
	)
	for (let start = 0; start < jobs.length; start += 10) {
		await Promise.all(
			jobs.slice(start, start + 10).map(async (job) => {
				const res = await fetch(`${baseUrl}/api/stock/restock`, {
					method: 'POST',
					headers,
					body: JSON.stringify({
						requestId: crypto.randomUUID(),
						itemId: job.itemId,
						quantity: job.quantity,
						expiresOn: job.day % 5 === 0 ? null : `2027-01-${String(job.day).padStart(2, '0')}`,
					}),
				})
				if (!res.ok) throw new Error(`seeding lot returned ${res.status}`)
			}),
		)
	}
	console.log(`seeded ${SEED_ITEMS} items with ${jobs.length} lots`)
}

async function seedShopping(cookie: string) {
	const headers = jsonHeaders(cookie)
	const inventory = (await (await fetch(`${baseUrl}/api/inventory`, { headers })).json()) as { items: { id: string }[] }
	const listed = inventory.items.filter((_, n) => n % 6 === 0)
	const res = await fetch(`${baseUrl}/api/shopping`, {
		method: 'POST',
		headers,
		body: JSON.stringify({ lines: listed.map((item) => ({ itemId: item.id, quantity: 2 })) }),
	})
	if (!res.ok) throw new Error(`seeding the shopping list returned ${res.status}`)
	for (const item of listed.slice(0, 5)) {
		const bought = await fetch(`${baseUrl}/api/stock/restock`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ requestId: crypto.randomUUID(), itemId: item.id, quantity: 1, expiresOn: null }),
		})
		if (!bought.ok) throw new Error(`restock for the bought entries returned ${bought.status}`)
	}
	console.log(`seeded ${listed.length} shopping entries, ${Math.min(5, listed.length)} of them bought`)
}

async function seedItems(cookie: string) {
	const headers = { cookie, 'content-type': 'application/json' }
	const inventory = (await (await fetch(`${baseUrl}/api/inventory`, { headers })).json()) as { categories: { id: string }[] }
	const categories = inventory.categories.map((c) => c.id)
	for (let start = 0; start < SEED_ITEMS; start += 10) {
		await Promise.all(
			Array.from({ length: 10 }, async (_, i) => {
				const n = start + i
				const res = await fetch(`${baseUrl}/api/items`, {
					method: 'POST',
					headers,
					body: JSON.stringify({
						name: `品目${n}`,
						unit: '個',
						categoryId: categories[n % categories.length],
						usualStoreId: null,
						minQuantity: n % 3 === 0 ? 2 : null,
					}),
				})
				if (!res.ok) throw new Error(`seeding item ${n} returned ${res.status}`)
			}),
		)
	}
}

async function freshInviteToken(cookie: string): Promise<string> {
	const res = await fetch(`${baseUrl}/api/invitations`, { method: 'POST', headers: { cookie } })
	if (!res.ok) throw new Error(`POST /api/invitations returned ${res.status}`)
	const { url } = (await res.json()) as { url: string }
	return url.split('/invite/')[1] ?? ''
}

const percentile = (sorted: number[], p: number) =>
	sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? NaN

const cookie = await sessionCookie()
console.log(`BASE_URL=${baseUrl} runs=${RUNS}${process.env.PROBE_COOKIE ? '' : ` items=${SEED_ITEMS}`}`)
console.log('endpoint'.padEnd(32), 'p50(ms)'.padStart(8), 'p95(ms)'.padStart(8), 'rows_read(max)'.padStart(15))

type Timed = { res: Response; ms: number }

async function report(path: string, runOnce: () => Promise<Timed>) {
	const times: number[] = []
	const rows: number[] = []
	for (let i = 0; i < RUNS; i++) {
		const { res, ms } = await runOnce()
		times.push(ms)
		if (!res.ok) throw new Error(`${path} returned ${res.status}`)
		const header = res.headers.get('x-d1-rows-read')
		if (header !== null) rows.push(Number(header))
	}
	times.sort((a, b) => a - b)
	console.log(
		path.padEnd(32),
		percentile(times, 50).toFixed(0).padStart(8),
		percentile(times, 95).toFixed(0).padStart(8),
		(rows.length ? String(Math.max(...rows)) : 'n/a').padStart(15),
	)
}

async function timed(url: string, init: RequestInit): Promise<Timed> {
	const start = performance.now()
	const res = await fetch(url, init)
	await res.arrayBuffer()
	return { res, ms: performance.now() - start }
}

for (const path of ENDPOINTS) {
	await report(path, () => timed(`${baseUrl}${path}`, { headers: { cookie } }))
}

await report('/api/invitations/:token/accept', async () => {
	const token = await freshInviteToken(cookie)
	const joiner = await testLoginCookie()
	return timed(`${baseUrl}/api/invitations/${token}/accept`, { method: 'POST', headers: { cookie: joiner } })
})

if (seeded) {
	const headers = jsonHeaders(cookie)
	const inventory = (await (await fetch(`${baseUrl}/api/inventory`, { headers })).json()) as { items: { id: string }[] }
	const itemId = inventory.items[0]?.id
	if (!itemId) throw new Error('no item to probe')

	await report('/api/items/:id', () => timed(`${baseUrl}/api/items/${itemId}`, { headers }))

	const stocked = await fetch(`${baseUrl}/api/stock/restock`, {
		method: 'POST',
		headers,
		body: JSON.stringify({ requestId: crypto.randomUUID(), itemId, quantity: 999, expiresOn: null }),
	})
	if (!stocked.ok) throw new Error(`restock returned ${stocked.status}`)

	await report('POST /api/stock/consume', () =>
		timed(`${baseUrl}/api/stock/consume`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ requestId: crypto.randomUUID(), lines: [{ itemId, quantity: 1 }] }),
		}),
	)
	await report('POST /api/stock/restock', () =>
		timed(`${baseUrl}/api/stock/restock`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ requestId: crypto.randomUUID(), itemId, quantity: 1, expiresOn: '2027-02-01' }),
		}),
	)
}
