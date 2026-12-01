import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { hashToken } from '../auth/token'
import { invitation } from '../db/schema'
import { toInstant } from '../../shared/ids'
import type { Ctx } from './route'
import { hasTestSecret } from './testSecret'

const bodySchema = z.object({ token: z.string().min(1) })

export async function expireInvitation(c: Ctx) {
	if (!(await hasTestSecret(c))) return c.json({ error: 'unauthenticated' }, 401)
	const body = bodySchema.safeParse(await c.req.json().catch(() => null))
	if (!body.success) return c.json({ error: 'invalid_request' }, 400)
	const expiresAt = toInstant(new Date(c.var.deps.now().getTime() - 1000))
	const updated = await c.var.db
		.update(invitation)
		.set({ expiresAt })
		.where(eq(invitation.tokenHash, await hashToken(body.data.token)))
		.returning({ id: invitation.id })
	return updated.length > 0 ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404)
}
