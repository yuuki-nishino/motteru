import { beforeEach, describe, expect, it } from 'vitest'
import { costMicroYen } from '../src/server/ai/model'
import type { Env } from '../src/server/env'
import { aiUsageResponseSchema, proposalResponseSchema } from '../src/shared/proposalApi'
import { countRows, fakeAi, harness, resetDb, testEnv } from './helpers'
import { json, member } from './member'

beforeEach(resetDb)

const SENTENCE = '牛乳2本と卵、ヨーグルトを買った。醤油を使い切った。洗剤を買い物リストに入れておいて'
const NOW = new Date('2026-12-17T03:00:00Z')

async function setup(reply: (ids: Record<string, string>) => string, options: { env?: Partial<Env> } = {}) {
	const ids: Record<string, string> = {}
	const ai = fakeAi(() => reply(ids))
	const h = harness({ ai, now: () => NOW, ...options })
	const m = await member(h, 'alice')
	const store = await m.store('ドラッグストアB')
	const items = {
		milk: await m.item({ name: '牛乳', unit: '本' }),
		egg: await m.item({ name: '卵', unit: 'パック', minQuantity: 2 }),
		yogurt: await m.item({ name: 'ヨーグルト' }),
		shoyu: await m.item({ name: '醤油', minQuantity: 1 }),
		detergent: await m.item({ name: '洗剤', usualStoreId: store.id }),
	}
	for (const [key, value] of Object.entries(items)) ids[key] = value.id
	await m.send('POST', '/api/stock/restock', { requestId: crypto.randomUUID(), itemId: items.shoyu.id, quantity: 1, expiresOn: null })
	await m.send('POST', '/api/shopping', { lines: [{ itemId: items.egg.id, quantity: 2 }] })
	const propose = (text = SENTENCE, headers: Record<string, string> = {}) =>
		h.request('/api/proposals/text', h.as(m.cookie, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify({ text }) }))
	return { h, m, ai, items, ids, propose }
}

const mockReply = (ids: Record<string, string>) =>
	JSON.stringify({
		operations: [
			{ kind: 'restock', item: { kind: 'existing', itemId: ids.milk }, quantity: 2, expiresOn: '2026-12-24' },
			{ kind: 'restock', item: { kind: 'existing', itemId: ids.egg }, quantity: 1, expiresOn: null },
			{ kind: 'restock', item: { kind: 'existing', itemId: ids.yogurt }, quantity: 1, expiresOn: null },
			{ kind: 'consume', item: { kind: 'existing', itemId: ids.shoyu }, amount: { all: true } },
			{ kind: 'addToList', item: { kind: 'existing', itemId: ids.detergent }, quantity: null },
		],
	})

const usageRows = async () =>
	(await testEnv().DB.prepare('SELECT kind, model, input_tokens AS inputTokens, output_tokens AS outputTokens, cost_micro_yen AS cost FROM ai_usage').all<{
		kind: string
		model: string
		inputTokens: number
		outputTokens: number
		cost: number
	}>()).results

describe('POST /api/proposals/text', () => {
	it('keeps category and store names apart under the staging row meter, where duplicate column names collapse', async () => {
		const { ai, propose, items } = await setup(mockReply, { env: { EXPOSE_D1_ROWS: '1' } })
		const res = await propose()
		expect(res.status).toBe(200)
		const body = proposalResponseSchema.parse(await res.json())
		const detergent = body.items.find((item) => item.id === items.detergent.id)
		expect(detergent).toMatchObject({ name: '洗剤', usualStoreName: 'ドラッグストアB' })
		expect(ai.calls[0]?.system).toContain(`${items.milk.id} | 牛乳 | `)
		expect(ai.calls[0]?.system).not.toMatch(new RegExp(`${items.milk.id} \\| 牛乳 \\| 牛乳`))
	})

	it('turns the mock sentence into the 5 operations and describes the items they point at', async () => {
		const { ai, propose, items } = await setup(mockReply)
		const res = await propose()
		expect(res.status).toBe(200)
		const body = proposalResponseSchema.parse(await res.json())
		expect(body.operations.map((op) => op.kind)).toEqual(['restock', 'restock', 'restock', 'consume', 'addToList'])
		const byName = new Map(body.items.map((i) => [i.name, i]))
		expect(body.items).toHaveLength(5)
		expect(byName.get('醤油')).toMatchObject({ id: items.shoyu.id, quantity: 1, minQuantity: 1, usualStoreName: null, onList: false })
		expect(byName.get('卵')).toMatchObject({ quantity: 0, minQuantity: 2, onList: true })
		expect(byName.get('洗剤')).toMatchObject({ usualStoreName: 'ドラッグストアB', onList: false })

		expect(ai.calls).toHaveLength(1)
		expect(ai.calls[0]?.user).toBe(SENTENCE)
		expect(ai.calls[0]?.system).toContain('今日は 2026-12-17 です')
		expect(ai.calls[0]?.system).toContain(`${items.milk.id} | 牛乳 | `)
	})

	it('changes neither the stock nor the list', async () => {
		const { propose, m } = await setup(mockReply)
		const before = [await countRows('lot'), await countRows('stock_event'), await countRows('shopping_list_entry')]
		await propose()
		expect([await countRows('lot'), await countRows('stock_event'), await countRows('shopping_list_entry')]).toEqual(before)
		expect((await m.send('GET', '/api/inventory')).status).toBe(200)
	})

	it('records one ai_usage row per call with the cost at the current rates', async () => {
		const { propose } = await setup(mockReply)
		await propose()
		await propose()
		const rows = await usageRows()
		expect(rows).toHaveLength(2)
		expect(rows[0]).toEqual({ kind: 'text', model: 'gpt-6-luna', inputTokens: 1000, outputTokens: 100, cost: costMicroYen(1000, 100) })
	})

	it('answers 422 for a reply that is not a proposal, still records the call, and leaves the stock alone', async () => {
		const { propose } = await setup(() => 'すみません、わかりません')
		const before = [await countRows('lot'), await countRows('stock_event')]
		const res = await propose()
		expect(res.status).toBe(422)
		expect(await res.json()).toEqual({ error: 'unparseable' })
		expect(await usageRows()).toHaveLength(1)
		expect([await countRows('lot'), await countRows('stock_event')]).toEqual(before)
	})

	it('answers 422 when an existing ref is not in this household master, including another household item', async () => {
		const { h, ids, propose } = await setup((ids) =>
			JSON.stringify({ operations: [{ kind: 'consume', item: { kind: 'existing', itemId: ids.foreign }, amount: { all: true } }] }),
		)
		ids.foreign = crypto.randomUUID()
		expect((await propose()).status).toBe(422)
		ids.foreign = (await (await member(h, 'bob')).item({ name: 'ほかの家の牛乳' })).id
		expect((await propose()).status).toBe(422)
		expect(await usageRows()).toHaveLength(2)
	})

	it('keeps new items as they are and does not list them under items', async () => {
		const { propose } = await setup(() =>
			JSON.stringify({ operations: [{ kind: 'restock', item: { kind: 'new', name: 'にんじん', categoryName: '野菜' }, quantity: 3, expiresOn: null }] }),
		)
		const body = proposalResponseSchema.parse(await (await propose()).json())
		expect(body.items).toEqual([])
		expect(body.operations).toHaveLength(1)
	})

	it('answers 502 when the AI call throws and records nothing', async () => {
		const h = harness({
			ai: async () => {
				throw new Error('network down')
			},
		})
		const m = await member(h, 'alice')
		const res = await m.send('POST', '/api/proposals/text', { text: '卵を買った' })
		expect(res.status).toBe(502)
		expect(await res.json()).toEqual({ error: 'ai_unavailable' })
		expect(await countRows('ai_usage')).toBe(0)
	})

	it('rejects empty and over-long text with 400 without calling the AI', async () => {
		const { m, ai } = await setup(mockReply)
		expect((await m.send('POST', '/api/proposals/text', { text: '   ' })).status).toBe(400)
		expect((await m.send('POST', '/api/proposals/text', { text: 'あ'.repeat(501) })).status).toBe(400)
		expect((await m.send('POST', '/api/proposals/text', {})).status).toBe(400)
		expect(ai.calls).toHaveLength(0)
		expect(await countRows('ai_usage')).toBe(0)
	})

	it('does not store the text anywhere in the database', async () => {
		const secret = '誰にも見せない一文ひみつ'
		const { propose } = await setup(() => '{"operations":[]}')
		await propose(secret)
		const tables = (await testEnv().DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'").all<{ name: string }>()).results
		expect(tables.length).toBeGreaterThan(5)
		for (const { name } of tables) {
			const rows = (await testEnv().DB.prepare(`SELECT * FROM ${name}`).all()).results
			expect(JSON.stringify(rows), name).not.toContain(secret)
		}
		const columns = (await testEnv().DB.prepare("SELECT name FROM pragma_table_info('ai_usage')").all<{ name: string }>()).results.map((c) => c.name)
		expect(columns.sort()).toEqual(['cost_micro_yen', 'created_at', 'household_id', 'id', 'input_tokens', 'kind', 'model', 'output_tokens'])
	})
})

describe('the E2E reply header', () => {
	const reply = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
	const env = { E2E_LOGIN_SECRET: 'e2e-secret' }

	it('uses the reply, skips the AI, and records a call with 0 tokens when the secret matches', async () => {
		const { propose, ai } = await setup(() => '', { env })
		const recorded = JSON.stringify({ operations: [{ kind: 'addToList', item: { kind: 'new', name: '洗剤詰め替え', categoryName: '日用品' }, quantity: null }] })
		const res = await propose(SENTENCE, { 'x-e2e-login-secret': 'e2e-secret', 'x-e2e-ai-reply': reply(recorded) })
		expect(res.status).toBe(200)
		expect(proposalResponseSchema.parse(await res.json()).operations[0]).toMatchObject({ item: { name: '洗剤詰め替え' } })
		expect(ai.calls).toHaveLength(0)
		expect(await usageRows()).toEqual([{ kind: 'text', model: 'e2e-replay', inputTokens: 0, outputTokens: 0, cost: 0 }])
	})

	it('ignores the header without the right secret, and on a deployment with no secret configured', async () => {
		const withEnv = await setup(() => '{"operations":[]}', { env })
		await withEnv.propose(SENTENCE, { 'x-e2e-login-secret': 'wrong', 'x-e2e-ai-reply': reply('{"operations":[{"bad":1}]}') })
		await withEnv.propose(SENTENCE, { 'x-e2e-ai-reply': reply('{"operations":[{"bad":1}]}') })
		expect(withEnv.ai.calls).toHaveLength(2)
		await resetDb()
		const production = await setup(() => '{"operations":[]}')
		await production.propose(SENTENCE, { 'x-e2e-login-secret': 'e2e-secret', 'x-e2e-ai-reply': reply('{"operations":[{"bad":1}]}') })
		expect(production.ai.calls).toHaveLength(1)
	})

	it('answers 400 for a header that is not base64 of UTF-8', async () => {
		const { propose, ai } = await setup(() => '', { env })
		const res = await propose(SENTENCE, { 'x-e2e-login-secret': 'e2e-secret', 'x-e2e-ai-reply': '!!!' })
		expect(res.status).toBe(400)
		expect(ai.calls).toHaveLength(0)
	})
})

describe('GET /api/ai-usage', () => {
	const insert = (householdId: string, createdAt: string, cost: number) =>
		testEnv().DB.prepare(
			"INSERT INTO ai_usage (id, household_id, kind, model, input_tokens, output_tokens, cost_micro_yen, created_at) VALUES (?, ?, 'text', 'gpt-6-luna', 1, 1, ?, ?)",
		)
			.bind(crypto.randomUUID(), householdId, cost, createdAt)
			.run()

	it('sums this month in Asia/Tokyo for the caller household only', async () => {
		const h = harness({ now: () => NOW })
		const a = await member(h, 'alice')
		const b = await member(h, 'bob')
		const idOf = async (m: typeof a) => ((await (await m.send('GET', '/api/household')).json()) as { household: { id: string } }).household.id
		const [idA, idB] = [await idOf(a), await idOf(b)]
		await insert(idA, '2026-11-30T14:59:59.999Z', 1_000_000)
		await insert(idA, '2026-11-30T15:00:00.000Z', 20_000)
		await insert(idA, '2026-12-16T00:00:00.000Z', 30_000)
		await insert(idB, '2026-12-16T00:00:00.000Z', 400_000)
		const usage = aiUsageResponseSchema.parse(await (await a.send('GET', '/api/ai-usage')).json())
		expect(usage).toEqual({ calls: 2, costMicroYen: 50_000 })
		const empty = aiUsageResponseSchema.parse(await (await (await member(h, 'carol')).send('GET', '/api/ai-usage')).json())
		expect(empty).toEqual({ calls: 0, costMicroYen: 0 })
	})

	it('counts the calls the text route made', async () => {
		const { m, propose } = await setup(() => '{"operations":[]}')
		await propose()
		await propose()
		const usage = aiUsageResponseSchema.parse(await (await m.send('GET', '/api/ai-usage')).json())
		expect(usage).toEqual({ calls: 2, costMicroYen: costMicroYen(1000, 100) * 2 })
	})
})
