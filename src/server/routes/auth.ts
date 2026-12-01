import { generateCodeVerifier, generateState } from 'arctic'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { upsertGoogleUser } from '../auth/identity'
import { createSession, deleteSession, isHttps, sessionToken, setSessionCookie, SESSION_COOKIE } from '../auth/session'
import type { Ctx } from './route'

const OIDC_COOKIE = 'motteru_oidc'
const OIDC_COOKIE_PATH = '/api/auth/google'
const INVITE_PATH = /^\/invite\/[A-Za-z0-9_-]+$/
const inviteOrNull = (value: string | undefined) => (value && INVITE_PATH.test(value) ? value : null)
const redirectUri = (c: Ctx) => `${new URL(c.req.url).origin}/api/auth/google/callback`

export function googleLogin(c: Ctx) {
	const state = generateState()
	const codeVerifier = generateCodeVerifier()
	const next = inviteOrNull(c.req.query('next'))
	setCookie(c, OIDC_COOKIE, [state, codeVerifier, next].filter(Boolean).join('.'), {
		httpOnly: true,
		secure: isHttps(c),
		sameSite: 'Lax',
		path: OIDC_COOKIE_PATH,
		maxAge: 600,
	})
	return c.redirect(c.var.deps.oidc(c.env).authorizationUrl(redirectUri(c), state, codeVerifier).toString())
}

export async function googleCallback(c: Ctx) {
	const [state, codeVerifier, next] = (getCookie(c, OIDC_COOKIE) ?? '').split('.')
	deleteCookie(c, OIDC_COOKIE, { path: OIDC_COOKIE_PATH })
	const code = c.req.query('code')
	if (!state || !codeVerifier || !code || c.req.query('state') !== state) {
		return c.redirect('/?loginError=1')
	}
	try {
		const claims = await c.var.deps.oidc(c.env).exchange(redirectUri(c), code, codeVerifier)
		const now = c.var.deps.now()
		const userId = await upsertGoogleUser(c.var.db, claims, now)
		const { token, expiresAt } = await createSession(c.var.db, userId, now)
		setSessionCookie(c, token, expiresAt)
		return c.redirect(inviteOrNull(next) ?? '/')
	} catch (error) {
		console.error('google login failed', error)
		return c.redirect('/?loginError=1')
	}
}

export async function logout(c: Ctx) {
	const token = sessionToken(c)
	if (token) await deleteSession(c.var.db, token)
	deleteCookie(c, SESSION_COOKIE, { path: '/' })
	return c.body(null, 204)
}
