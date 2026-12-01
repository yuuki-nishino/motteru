import { and, eq, gt, sql } from 'drizzle-orm'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { HouseholdDto, UserDto } from '../../shared/api'
import { type HouseholdId, type Instant, type UserId, toInstant } from '../../shared/ids'
import type { Db } from '../db/client'
import { household, membership, session, user } from '../db/schema'

export const SESSION_COOKIE = 'motteru_session'
const SESSION_DAYS = 30

export type Principal = { user: UserDto; household: HouseholdDto | null }

const toHex = (bytes: ArrayBuffer) =>
	[...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')

const hashToken = async (token: string) =>
	toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))

export const isHttps = (c: Context) => new URL(c.req.url).protocol === 'https:'

export async function createSession(db: Db, userId: UserId, now: Date) {
	const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '')
	const expiresAt = toInstant(new Date(now.getTime() + SESSION_DAYS * 86_400_000))
	await db.insert(session).values({ tokenHash: await hashToken(token), userId, expiresAt })
	return { token, expiresAt }
}

export function setSessionCookie(c: Context, token: string, expiresAt: Instant) {
	setCookie(c, SESSION_COOKIE, token, {
		httpOnly: true,
		secure: isHttps(c),
		sameSite: 'Lax',
		path: '/',
		expires: new Date(expiresAt),
	})
}

export async function findPrincipal(db: Db, token: string, now: Date): Promise<Principal | null> {
	const row = await db
		.select({
			userId: sql<UserId>`${user.id}`.as('user_id'),
			displayName: user.displayName,
			householdId: sql<HouseholdId | null>`${household.id}`.as('household_id'),
			householdName: sql<string | null>`${household.name}`.as('household_name'),
			timeZone: sql<'Asia/Tokyo' | null>`${household.timeZone}`.as('household_time_zone'),
		})
		.from(session)
		.innerJoin(user, eq(user.id, session.userId))
		.leftJoin(membership, eq(membership.userId, user.id))
		.leftJoin(household, eq(household.id, membership.householdId))
		.where(and(eq(session.tokenHash, await hashToken(token)), gt(session.expiresAt, toInstant(now))))
		.get()
	if (!row) return null
	return {
		user: { id: row.userId, displayName: row.displayName },
		household:
			row.householdId && row.householdName && row.timeZone
				? { id: row.householdId, name: row.householdName, timeZone: row.timeZone }
				: null,
	}
}

export const sessionToken = (c: Context) => getCookie(c, SESSION_COOKIE)
