import { and, eq, notExists, sql } from 'drizzle-orm'
import { type UserId, newIdentityId, newUserId, toInstant } from '../../shared/ids'
import type { Db } from '../db/client'
import { identity, user } from '../db/schema'
import type { GoogleClaims } from './oidc'

export async function upsertGoogleUser(db: Db, claims: GoogleClaims, now: Date): Promise<UserId> {
	const find = () =>
		db
			.select({ userId: identity.userId })
			.from(identity)
			.where(and(eq(identity.provider, 'google'), eq(identity.subject, claims.sub)))
			.get()
	const existing = await find()
	if (existing) return existing.userId

	const userId = newUserId()
	const createdAt = toInstant(now)
	await db.batch([
		db.insert(user).values({
			id: userId,
			displayName: claims.name ?? claims.email?.split('@')[0] ?? 'ユーザー',
			createdAt,
		}),
		db
			.insert(identity)
			.values({
				id: newIdentityId(),
				userId,
				provider: 'google',
				subject: claims.sub,
				email: claims.email,
				createdAt,
			})
			.onConflictDoNothing(),
		db.delete(user).where(
			and(
				eq(user.id, userId),
				notExists(db.select({ one: sql`1` }).from(identity).where(eq(identity.userId, userId))),
			),
		),
	])
	const winner = await find()
	if (!winner) throw new Error('identity missing after upsert')
	return winner.userId
}
