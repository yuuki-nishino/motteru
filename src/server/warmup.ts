import { createLocalJWKSet } from 'jose'
import { createApp } from './app'
import { upsertGoogleUser } from './auth/identity'
import { verifyIdToken } from './auth/oidc'
import { findPrincipal } from './auth/session'
import { createDb } from './db/client'
import type { Env } from './env'
import { WARMUP_AUDIENCE, WARMUP_ID_TOKEN, WARMUP_ISSUED_AT, WARMUP_JWKS } from './warmupFixture'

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
