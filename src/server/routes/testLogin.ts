import { z } from 'zod'
import { upsertGoogleUser } from '../auth/identity'
import { createSession, setSessionCookie } from '../auth/session'
import type { Ctx } from './route'

const bodySchema = z.object({ subject: z.string().min(1).max(100).optional() })

const digest = async (value: string) =>
	new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))

export const E2E_SECRET_HEADER = 'x-e2e-login-secret'

export async function testLogin(c: Ctx) {
	const expected = c.env.E2E_LOGIN_SECRET
	const given = c.req.header(E2E_SECRET_HEADER)
	if (!expected || !given) return c.json({ error: 'unauthenticated' }, 401)
	const [a, b] = await Promise.all([digest(expected), digest(given)])
	if (!crypto.subtle.timingSafeEqual(a, b)) return c.json({ error: 'unauthenticated' }, 401)

	const body = bodySchema.safeParse(await c.req.json().catch(() => ({})))
	if (!body.success) return c.json({ error: 'invalid_request' }, 400)
	const subject = body.data.subject ?? `e2e-${crypto.randomUUID()}`
	const now = c.var.deps.now()
	const userId = await upsertGoogleUser(
		c.var.db,
		{ sub: `e2e:${subject}`, email: null, name: `E2E ${subject.slice(0, 8)}` },
		now,
	)
	const { token, expiresAt } = await createSession(c.var.db, userId, now)
	setSessionCookie(c, token, expiresAt)
	return c.json({ ok: true })
}
