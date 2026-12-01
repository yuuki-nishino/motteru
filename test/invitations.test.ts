import { beforeEach, describe, expect, it } from 'vitest'
import {
	type CreateInvitationResponse,
	type HouseholdResponse,
	acceptInvitationErrorSchema,
	createInvitationResponseSchema,
	householdResponseSchema,
	meResponseSchema,
} from '../src/shared/api'
import { countRows, harness, resetDb, testEnv, type Harness } from './helpers'

beforeEach(resetDb)

const DAY = 86_400_000
const alice = { sub: 'alice', email: null, name: 'Alice' }
const bob = { sub: 'bob', email: null, name: 'Bob' }
const carol = { sub: 'carol', email: null, name: 'Carol' }
const json = { 'content-type': 'application/json' }

async function household(h: Harness, name = 'A家') {
	const cookie = await h.loginAs(alice)
	await h.createHouseholdAs(cookie, name)
	return cookie
}

async function invite(h: Harness, cookie: string) {
	const res = await h.request('/api/invitations', h.as(cookie, { method: 'POST' }))
	expect(res.status).toBe(201)
	const body = createInvitationResponseSchema.parse(await res.json())
	return { ...body, token: body.url.split('/invite/')[1] ?? '' }
}

const accept = (h: Harness, cookie: string, token: string) =>
	h.request(`/api/invitations/${token}/accept`, h.as(cookie, { method: 'POST' }))

const readHousehold = async (h: Harness, cookie: string): Promise<HouseholdResponse> =>
	householdResponseSchema.parse(await (await h.request('/api/household', h.as(cookie))).json())

const invitationState = async (id: string) =>
	(await testEnv().DB.prepare('SELECT state FROM invitation WHERE id = ?').bind(id).first<{ state: string }>())?.state

const memberships = (name: string) =>
	testEnv()
		.DB.prepare('SELECT COUNT(*) AS n FROM membership m JOIN user u ON u.id = m.user_id WHERE u.display_name = ?')
		.bind(name)
		.first<{ n: number }>()
		.then((r) => r?.n ?? 0)

describe('creating an invitation', () => {
	it('returns a link on the request origin that expires in 7 days', async () => {
		const now = new Date('2026-12-01T00:00:00.000Z')
		const h = harness({ now: () => now })
		const a = await household(h)
		const created: CreateInvitationResponse = await invite(h, a)
		expect(created.url).toMatch(/^http:\/\/localhost\/invite\/[A-Za-z0-9_-]{43}$/)
		expect(created.expiresAt).toBe(new Date(now.getTime() + 7 * DAY).toISOString())
		const listed = await readHousehold(h, a)
		expect(listed.invitations).toEqual([{ id: created.id, expiresAt: created.expiresAt }])
	})

	it('stores only the hash, never the raw token', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const row = await testEnv().DB.prepare('SELECT * FROM invitation').first<Record<string, unknown>>()
		expect(JSON.stringify(row)).not.toContain(created.token)
		expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/)
	})

	it('lists pending invitations newest first and drops expired ones', async () => {
		let now = new Date('2026-12-01T00:00:00.000Z')
		const h = harness({ now: () => now })
		const a = await household(h)
		const first = await invite(h, a)
		now = new Date(now.getTime() + 3 * DAY)
		const second = await invite(h, a)
		expect((await readHousehold(h, a)).invitations.map((i) => i.id)).toEqual([second.id, first.id])
		now = new Date(now.getTime() + 5 * DAY)
		expect((await readHousehold(h, a)).invitations.map((i) => i.id)).toEqual([second.id])
	})
})

describe('accepting an invitation', () => {
	it('a household-less user joins and both see each other', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const b = await h.loginAs(bob)

		const res = await accept(h, b, created.token)
		expect(res.status).toBe(200)
		const me = meResponseSchema.parse(await res.json())
		expect(me.kind).toBe('member')
		if (me.kind === 'member') expect(me.household.name).toBe('A家')

		for (const cookie of [a, b]) {
			const listed = await readHousehold(h, cookie)
			expect(listed.household.name).toBe('A家')
			expect(listed.members.map((m) => [m.displayName, m.role])).toEqual([
				['Alice', 'owner'],
				['Bob', 'member'],
			])
			expect(listed.invitations).toEqual([])
		}
		expect(await invitationState(created.id)).toBe('accepted')
	})

	it('accepting twice as the same user succeeds both times with one membership', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const b = await h.loginAs(bob)
		expect((await accept(h, b, created.token)).status).toBe(200)
		expect((await accept(h, b, created.token)).status).toBe(200)
		expect(await memberships('Bob')).toBe(1)
		expect(await countRows('membership')).toBe(2)
	})

	it('two users racing for one invitation: one joins, the other is told it is used', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const b = await h.loginAs(bob)
		const c = await h.loginAs(carol)
		const [rb, rc] = await Promise.all([accept(h, b, created.token), accept(h, c, created.token)])
		expect([rb.status, rc.status].sort()).toEqual([200, 409])
		expect(await countRows('membership')).toBe(2)
	})

	it('the owner opening their own link does not consume it', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		expect((await accept(h, a, created.token)).status).toBe(200)
		expect(await invitationState(created.id)).toBe('pending')
		const b = await h.loginAs(bob)
		expect((await accept(h, b, created.token)).status).toBe(200)
	})

	it('a user already in another household is refused and the invitation stays usable', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const b = await h.loginAs(bob)
		await h.createHouseholdAs(b, 'B家')

		const res = await accept(h, b, created.token)
		expect(res.status).toBe(409)
		expect(acceptInvitationErrorSchema.parse(await res.json())).toEqual({ error: 'already_member' })
		expect(await invitationState(created.id)).toBe('pending')
		expect(await memberships('Bob')).toBe(1)
		expect((await readHousehold(h, b)).household.name).toBe('B家')

		const c = await h.loginAs(carol)
		expect((await accept(h, c, created.token)).status).toBe(200)
	})

	it('an unauthenticated accept is 401', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const res = await h.request(`/api/invitations/${created.token}/accept`, { method: 'POST' })
		expect(res.status).toBe(401)
		expect(await invitationState(created.id)).toBe('pending')
	})
})

describe('unavailable invitations', () => {
	const unavailable = async (res: Response) => {
		const body = acceptInvitationErrorSchema.parse(await res.json())
		return body.error === 'invitation_unavailable' ? body.reason : body.error
	}

	it('an expired invitation is refused with expired', async () => {
		let now = new Date('2026-12-01T00:00:00.000Z')
		const h = harness({ now: () => now })
		const a = await household(h)
		const created = await invite(h, a)
		const b = await h.loginAs(bob)
		now = new Date(now.getTime() + 8 * DAY)
		const res = await accept(h, b, created.token)
		expect(res.status).toBe(409)
		expect(await unavailable(res)).toBe('expired')
		expect(await memberships('Bob')).toBe(0)
		expect(await invitationState(created.id)).toBe('pending')
	})

	it('an invitation used by someone else is refused with used', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const b = await h.loginAs(bob)
		const c = await h.loginAs(carol)
		expect((await accept(h, b, created.token)).status).toBe(200)
		const res = await accept(h, c, created.token)
		expect(res.status).toBe(409)
		expect(await unavailable(res)).toBe('used')
		expect(await memberships('Carol')).toBe(0)
		expect(await invitationState(created.id)).toBe('accepted')
	})

	it('a revoked invitation is refused with revoked', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		expect((await h.request(`/api/invitations/${created.id}`, h.as(a, { method: 'DELETE' }))).status).toBe(204)
		const b = await h.loginAs(bob)
		const res = await accept(h, b, created.token)
		expect(res.status).toBe(409)
		expect(await unavailable(res)).toBe('revoked')
		expect(await memberships('Bob')).toBe(0)
		expect(await invitationState(created.id)).toBe('revoked')
		expect((await readHousehold(h, a)).invitations).toEqual([])
	})

	it('a garbage token is refused with not_found', async () => {
		const h = harness()
		await household(h)
		const b = await h.loginAs(bob)
		const res = await accept(h, b, 'garbage')
		expect(res.status).toBe(404)
		expect(await unavailable(res)).toBe('not_found')
		expect(await memberships('Bob')).toBe(0)
	})
})

describe('revoking an invitation', () => {
	it("another household cannot revoke it and it stays pending", async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const b = await h.loginAs(bob)
		await h.createHouseholdAs(b, 'B家')
		const res = await h.request(`/api/invitations/${created.id}`, h.as(b, { method: 'DELETE' }))
		expect(res.status).toBe(404)
		expect(await invitationState(created.id)).toBe('pending')
	})

	it('is idempotent, 404 for unknown ids and 409 once someone has joined', async () => {
		const h = harness()
		const a = await household(h)
		const revoke = (id: string) => h.request(`/api/invitations/${id}`, h.as(a, { method: 'DELETE' }))
		const first = await invite(h, a)
		expect((await revoke(first.id)).status).toBe(204)
		expect((await revoke(first.id)).status).toBe(204)
		expect((await revoke(crypto.randomUUID())).status).toBe(404)
		expect((await revoke('not-a-uuid')).status).toBe(404)

		const second = await invite(h, a)
		const b = await h.loginAs(bob)
		await accept(h, b, second.token)
		const res = await revoke(second.id)
		expect(res.status).toBe(409)
		expect(await res.json()).toEqual({ error: 'invitation_used' })
		expect(await invitationState(second.id)).toBe('accepted')
	})
})

describe('renaming the household', () => {
	const rename = (h: Harness, cookie: string, body: unknown) =>
		h.request('/api/household', h.as(cookie, { method: 'PATCH', headers: json, body: JSON.stringify(body) }))

	it('changes only the caller household, and any member can do it', async () => {
		const h = harness()
		const a = await household(h)
		const b = await h.loginAs(bob)
		await h.createHouseholdAs(b, 'B家')
		const res = await rename(h, b, { name: '  新しいB家  ' })
		expect(res.status).toBe(200)
		expect(await res.json()).toMatchObject({ name: '新しいB家', timeZone: 'Asia/Tokyo' })
		expect((await readHousehold(h, b)).household.name).toBe('新しいB家')
		expect((await readHousehold(h, a)).household.name).toBe('A家')

		const created = await invite(h, a)
		const c = await h.loginAs(carol)
		await accept(h, c, created.token)
		expect((await rename(h, c, { name: 'みんなの家' })).status).toBe(200)
		expect((await readHousehold(h, a)).household.name).toBe('みんなの家')
	})

	it('rejects an empty, blank, over-long or missing name', async () => {
		const h = harness()
		const a = await household(h)
		for (const body of [{ name: '' }, { name: '   ' }, { name: 'x'.repeat(41) }, {}, null]) {
			expect((await rename(h, a, body)).status).toBe(400)
		}
		expect((await readHousehold(h, a)).household.name).toBe('A家')
	})
})

describe('logout', () => {
	it('deletes the session row and the cookie, after which /api/me is 401', async () => {
		const h = harness()
		const a = await household(h)
		expect(await countRows('session')).toBe(1)
		const res = await h.request('/api/auth/logout', h.as(a, { method: 'POST' }))
		expect(res.status).toBe(204)
		expect(res.headers.getSetCookie().some((c) => c.startsWith('motteru_session=') && c.includes('Max-Age=0'))).toBe(true)
		expect(await countRows('session')).toBe(0)
		expect((await h.request('/api/me', h.as(a))).status).toBe(401)
	})

	it('without a cookie is still 204', async () => {
		const h = harness()
		expect((await h.request('/api/auth/logout', { method: 'POST' })).status).toBe(204)
	})

	it('leaves other sessions alone', async () => {
		const h = harness()
		const first = await h.loginAs(alice)
		const second = await h.loginAs(alice)
		await h.request('/api/auth/logout', h.as(first, { method: 'POST' }))
		expect((await h.request('/api/me', h.as(second))).status).toBe(200)
	})
})

describe('returning to an invitation after login', () => {
	const callbackLocation = async (next: string | null) => {
		const h = harness()
		const query = next === null ? '' : `?next=${encodeURIComponent(next)}`
		const start = await h.request(`/api/auth/google/login${query}`)
		const state = new URL(start.headers.get('location') ?? '').searchParams.get('state')
		const res = await h.request(`/api/auth/google/callback?code=c&state=${state}`, {
			headers: { cookie: h.cookieHeader(start, 'motteru_oidc') ?? '' },
		})
		return res.headers.get('location')
	}

	it('honors an invite path', async () => {
		expect(await callbackLocation('/invite/abc-DEF_123')).toBe('/invite/abc-DEF_123')
	})

	it.each(['https://evil.example', '//evil', '/foo', '/invite/', '/invite/a/b', '/invite/a?x=1', '/invite/a.b'])(
		'ignores %s',
		async (next) => {
			expect(await callbackLocation(next)).toBe('/')
		},
	)

	it('defaults to / without next', async () => {
		expect(await callbackLocation(null)).toBe('/')
	})
})

describe('test-only expire route', () => {
	const secret = 'e2e-secret'
	const expire = (h: Harness, token: string, headers: Record<string, string> = {}) =>
		h.request('/api/test/invitations/expire', {
			method: 'POST',
			headers: { ...json, ...headers },
			body: JSON.stringify({ token }),
		})

	it('does not exist when E2E_LOGIN_SECRET is unset', async () => {
		const h = harness()
		const a = await household(h)
		const created = await invite(h, a)
		const res = await expire(h, created.token, { 'x-e2e-login-secret': secret })
		expect(res.status).toBe(404)
	})

	it('rejects a missing or wrong secret', async () => {
		const h = harness({ env: { E2E_LOGIN_SECRET: secret } })
		const a = await household(h)
		const created = await invite(h, a)
		expect((await expire(h, created.token)).status).toBe(401)
		expect((await expire(h, created.token, { 'x-e2e-login-secret': 'nope' })).status).toBe(401)
		const b = await h.loginAs(bob)
		expect((await accept(h, b, created.token)).status).toBe(200)
	})

	it('expires the invitation when the secret matches', async () => {
		const h = harness({ env: { E2E_LOGIN_SECRET: secret } })
		const a = await household(h)
		const created = await invite(h, a)
		expect((await expire(h, created.token, { 'x-e2e-login-secret': secret })).status).toBe(200)
		const b = await h.loginAs(bob)
		const res = await accept(h, b, created.token)
		expect(res.status).toBe(409)
		expect(await res.json()).toEqual({ error: 'invitation_unavailable', reason: 'expired' })
		expect((await expire(h, 'unknown', { 'x-e2e-login-secret': secret })).status).toBe(404)
	})
})

describe('D1 reads for GET /api/household', () => {
	const rowsRead = async (h: Harness, cookie: string) => {
		const res = await h.request('/api/household', h.as(cookie))
		expect(res.status).toBe(200)
		return Number(res.headers.get('x-d1-rows-read'))
	}

	it('do not grow when another household creates many invitations', async () => {
		const h = harness({ env: { EXPOSE_D1_ROWS: '1' } })
		const a = await household(h)
		const b = await h.loginAs(bob)
		await h.createHouseholdAs(b, 'B家')
		await invite(h, b)
		const before = await rowsRead(h, b)
		for (let i = 0; i < 25; i++) await invite(h, a)
		const after25 = await rowsRead(h, b)
		expect(after25).toBeLessThanOrEqual(before + 1)
		for (let i = 0; i < 25; i++) await invite(h, a)
		expect(await rowsRead(h, b)).toBe(after25)
	})
})
