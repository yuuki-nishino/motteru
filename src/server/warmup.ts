import { createLocalJWKSet } from 'jose'
import { createApp } from './app'
import { upsertGoogleUser } from './auth/identity'
import { verifyIdToken } from './auth/oidc'
import { findPrincipal } from './auth/session'
import { createDb } from './db/client'
import type { Env } from './env'
import { WARMUP_AUDIENCE, WARMUP_ID_TOKEN, WARMUP_ISSUED_AT, WARMUP_JWKS } from './warmupFixture'

// Workers bill CPU per request, not for global scope. The first login callback in an isolate is the first
// request to run jose, drizzle and the router, so it pays their one-time setup. Run those paths once at
// module load. Global scope forbids I/O and random values, so the DB is a stub and no session is created.
const result = { results: [], success: true, meta: {} }
const statement = { bind: () => statement, raw: async () => [['warmup']], run: async () => result, all: async () => result }
const stubD1 = { prepare: () => statement, batch: async () => [] } as unknown as D1Database

export async function warm() {
	const claims = await verifyIdToken(WARMUP_ID_TOKEN, {
		clientId: WARMUP_AUDIENCE,
		jwks: createLocalJWKSet(WARMUP_JWKS),
		now: WARMUP_ISSUED_AT,
	})
	const db = createDb(stubD1)
	await upsertGoogleUser(db, claims, WARMUP_ISSUED_AT)
	await findPrincipal(db, 'warmup', WARMUP_ISSUED_AT)
	createApp({ DB: stubD1 } as Env).router.match('GET', '/api/auth/google/callback')
}
