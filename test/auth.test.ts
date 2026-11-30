import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/server/app'
import { upsertGoogleUser } from '../src/server/auth/identity'
import { createDb } from '../src/server/db/client'
import { countRows, harness, resetDb, testEnv } from './helpers'

beforeEach(resetDb)

describe('login', () => {
	it('redirects to Google with client_id, PKCE challenge and a redirect_uri derived from the request origin', async () => {
		const { env } = harness()
		const app = createApp(env)
		const res = await app.request('https://motteru-staging.example.workers.dev/api/auth/google/login', {}, env)
		expect(res.status).toBe(302)
		const url = new URL(res.headers.get('location') ?? '')
		expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
		expect(url.searchParams.get('client_id')).toBe(env.GOOGLE_CLIENT_ID)
		expect(url.searchParams.get('code_challenge_method')).toBe('S256')
		expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/)
		expect(url.searchParams.get('redirect_uri')).toBe(
			'https://motteru-staging.example.workers.dev/api/auth/google/callback',
		)
		expect(url.searchParams.get('response_type')).toBe('code')
		const cookie = res.headers.get('set-cookie') ?? ''
		expect(cookie).toContain('HttpOnly')
		expect(cookie).toContain('Secure')
		expect(cookie).toContain('SameSite=Lax')
	})

	it('creates a session cookie that is HttpOnly and not the stored value', async () => {
		const h = harness()
		const start = await h.request('/api/auth/google/login')
		const state = new URL(start.headers.get('location') ?? '').searchParams.get('state')
		const res = await h.request(`/api/auth/google/callback?code=c&state=${state}`, {
			headers: { cookie: h.cookieHeader(start, 'motteru_oidc') ?? '' },
		})
		expect(res.status).toBe(302)
		expect(res.headers.get('location')).toBe('/')
		const setCookie = res.headers.getSetCookie().find((c) => c.startsWith('motteru_session='))
		expect(setCookie).toContain('HttpOnly')
		const rawToken = setCookie?.split(';')[0]?.split('=')[1] ?? ''
		const stored = await env.DB.prepare('SELECT token_hash FROM session').all<{ token_hash: string }>()
		expect(stored.results).toHaveLength(1)
		expect(stored.results[0]?.token_hash).not.toBe(rawToken)
		expect(stored.results[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/)
	})

	it('rejects a callback whose state does not match and creates no session', async () => {
		const h = harness()
		const start = await h.request('/api/auth/google/login')
		const res = await h.request('/api/auth/google/callback?code=c&state=forged', {
			headers: { cookie: h.cookieHeader(start, 'motteru_oidc') ?? '' },
		})
		expect(res.headers.get('location')).toBe('/?loginError=1')
		expect(res.headers.getSetCookie().some((c) => c.startsWith('motteru_session=') && !c.includes('Max-Age=0'))).toBe(false)
		expect(await countRows('session')).toBe(0)
	})

	it('rejects a callback without the state cookie', async () => {
		const h = harness()
		const res = await h.request('/api/auth/google/callback?code=c&state=x')
		expect(res.headers.get('location')).toBe('/?loginError=1')
	})

	it('logging in twice with the same Google account yields one user and one identity', async () => {
		const h = harness()
		const claims = { sub: 'same-sub', email: 'x@example.com', name: 'X' }
		const first = await h.loginAs(claims)
		const second = await h.loginAs(claims)
		expect(first).not.toBe(second)
		expect(await countRows('user')).toBe(1)
		expect(await countRows('identity')).toBe(1)
		expect(await countRows('session')).toBe(2)
	})
})

describe('upsertGoogleUser', () => {
	const claims = { sub: 'g-1', email: 'g@example.com', name: 'G' }

	it('is idempotent for sequential calls', async () => {
		const db = createDb(testEnv().DB)
		const a = await upsertGoogleUser(db, claims, new Date())
		const b = await upsertGoogleUser(db, claims, new Date())
		expect(a).toBe(b)
		expect(await countRows('user')).toBe(1)
		expect(await countRows('identity')).toBe(1)
	})

	it('is idempotent for concurrent calls', async () => {
		const db = createDb(testEnv().DB)
		const ids = await Promise.all(Array.from({ length: 5 }, () => upsertGoogleUser(db, claims, new Date())))
		expect(new Set(ids).size).toBe(1)
		expect(await countRows('user')).toBe(1)
		expect(await countRows('identity')).toBe(1)
	})

	it('keeps different Google accounts apart', async () => {
		const db = createDb(testEnv().DB)
		await upsertGoogleUser(db, claims, new Date())
		await upsertGoogleUser(db, { ...claims, sub: 'g-2' }, new Date())
		expect(await countRows('user')).toBe(2)
		expect(await countRows('identity')).toBe(2)
	})
})
