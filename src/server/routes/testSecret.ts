import type { Ctx } from './route'

const digest = async (value: string) =>
	new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))

export async function hasTestSecret(c: Ctx): Promise<boolean> {
	const expected = c.env.E2E_LOGIN_SECRET
	const given = c.req.header('x-e2e-login-secret')
	if (!expected || !given) return false
	const [a, b] = await Promise.all([digest(expected), digest(given)])
	return crypto.subtle.timingSafeEqual(a, b)
}
