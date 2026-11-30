import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CATEGORIES, createHousehold } from '../src/server/commands/createHousehold'
import { createDb } from '../src/server/db/client'
import { meResponseSchema } from '../src/shared/api'
import { countRows, harness, resetDb, testEnv } from './helpers'

beforeEach(resetDb)

const alice = { sub: 'alice', email: 'alice@example.com', name: 'Alice' }

describe('access control', () => {
	it.each([
		['GET', '/api/me'],
		['GET', '/api/household'],
		['POST', '/api/household'],
	])('%s %s without a session is 401', async (method, path) => {
		const h = harness()
		const res = await h.request(path, { method })
		expect(res.status).toBe(401)
	})

	it('a garbage or expired session cookie is 401', async () => {
		const h = harness()
		const res = await h.request('/api/me', h.as('motteru_session=not-a-real-token'))
		expect(res.status).toBe(401)
	})

	it('unknown API paths are 404', async () => {
		const h = harness()
		expect((await h.request('/api/nope')).status).toBe(404)
	})
})

describe('GET /api/me', () => {
	it('a user without a household needs one', async () => {
		const h = harness()
		const cookie = await h.loginAs(alice)
		const res = await h.request('/api/me', h.as(cookie))
		expect(res.status).toBe(200)
		const body = meResponseSchema.parse(await res.json())
		expect(body.kind).toBe('needsHousehold')
		expect(body.user.displayName).toBe('Alice')
	})

	it('a user with a household is a member', async () => {
		const h = harness()
		const cookie = await h.loginAs(alice)
		await h.createHouseholdAs(cookie, 'わが家')
		const body = meResponseSchema.parse(await (await h.request('/api/me', h.as(cookie))).json())
		expect(body.kind).toBe('member')
		if (body.kind === 'member') expect(body.household.name).toBe('わが家')
	})
})

describe('household creation', () => {
	it('creates the household, an owner membership and the four default categories', async () => {
		const h = harness()
		const cookie = await h.loginAs(alice)
		const res = await h.createHouseholdAs(cookie, '  わが家  ')
		expect(res.status).toBe(201)
		const household = await (await h.request('/api/household', h.as(cookie))).json<{
			household: { name: string; timeZone: string }
			categories: { name: string; sortOrder: number }[]
		}>()
		expect(household.household.name).toBe('わが家')
		expect(household.household.timeZone).toBe('Asia/Tokyo')
		expect(household.categories.map((c) => c.name)).toEqual([...DEFAULT_CATEGORIES])
		const role = await testEnv().DB.prepare('SELECT role FROM membership').first<{ role: string }>()
		expect(role?.role).toBe('owner')
	})

	it('rejects an empty or over-long name', async () => {
		const h = harness()
		const cookie = await h.loginAs(alice)
		expect((await h.createHouseholdAs(cookie, '   ')).status).toBe(400)
		expect((await h.createHouseholdAs(cookie, 'x'.repeat(41))).status).toBe(400)
		expect(await countRows('household')).toBe(0)
	})

	it('rejects a second household for the same user and writes nothing', async () => {
		const h = harness()
		const cookie = await h.loginAs(alice)
		expect((await h.createHouseholdAs(cookie, 'first')).status).toBe(201)
		expect((await h.createHouseholdAs(cookie, 'second')).status).toBe(409)
		expect(await countRows('household')).toBe(1)
		expect(await countRows('membership')).toBe(1)
		expect(await countRows('category')).toBe(DEFAULT_CATEGORIES.length)
	})

	it('createHousehold command refuses a user who already has a membership', async () => {
		const h = harness()
		await h.loginAs(alice)
		const db = createDb(testEnv().DB)
		const row = await testEnv().DB.prepare('SELECT id FROM user').first<{ id: string }>()
		const userId = row?.id as never
		expect((await createHousehold(db, userId, 'one', new Date())).kind).toBe('created')
		expect((await createHousehold(db, userId, 'two', new Date())).kind).toBe('alreadyMember')
		expect(await countRows('household')).toBe(1)
	})
})

describe('test login route', () => {
	const secret = 'e2e-secret'

	it('does not exist when E2E_LOGIN_SECRET is unset', async () => {
		const h = harness()
		const res = await h.request('/api/test/login', { method: 'POST', headers: { 'x-e2e-login-secret': secret } })
		expect(res.status).toBe(404)
	})

	it('rejects a missing or wrong secret when enabled', async () => {
		const h = harness({ env: { E2E_LOGIN_SECRET: secret } })
		expect((await h.request('/api/test/login', { method: 'POST' })).status).toBe(401)
		const wrong = await h.request('/api/test/login', { method: 'POST', headers: { 'x-e2e-login-secret': 'nope' } })
		expect(wrong.status).toBe(401)
		expect(await countRows('session')).toBe(0)
	})

	it('logs in a test user when the secret matches', async () => {
		const h = harness({ env: { E2E_LOGIN_SECRET: secret } })
		const res = await h.request('/api/test/login', { method: 'POST', headers: { 'x-e2e-login-secret': secret } })
		expect(res.status).toBe(200)
		const cookie = h.cookieHeader(res, 'motteru_session') ?? ''
		const me = meResponseSchema.parse(await (await h.request('/api/me', h.as(cookie))).json())
		expect(me.kind).toBe('needsHousehold')
	})
})

describe('x-d1-rows-read', () => {
	it('is returned only when EXPOSE_D1_ROWS is 1', async () => {
		const off = harness()
		const cookie = await off.loginAs(alice)
		expect((await off.request('/api/me', off.as(cookie))).headers.has('x-d1-rows-read')).toBe(false)

		const on = harness({ env: { EXPOSE_D1_ROWS: '1' } })
		const res = await on.request('/api/me', on.as(cookie))
		expect(res.status).toBe(200)
		expect(Number(res.headers.get('x-d1-rows-read'))).toBeGreaterThan(0)
	})

	it('does not change what the API returns', async () => {
		const on = harness({ env: { EXPOSE_D1_ROWS: '1' } })
		const cookie = await on.loginAs(alice)
		await on.createHouseholdAs(cookie, 'わが家')
		const body = meResponseSchema.parse(await (await on.request('/api/me', on.as(cookie))).json())
		expect(body.kind).toBe('member')
		if (body.kind === 'member') {
			expect(body.household.name).toBe('わが家')
			expect(body.user.displayName).toBe('Alice')
		}
	})
})
