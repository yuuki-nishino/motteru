import { createLocalJWKSet } from 'jose'
import { describe, expect, it } from 'vitest'
import { verifyIdToken } from '../src/server/auth/oidc'
import { warm } from '../src/server/warmup'
import { WARMUP_AUDIENCE, WARMUP_ID_TOKEN, WARMUP_ISSUED_AT, WARMUP_JWKS } from '../src/server/warmupFixture'

describe('startup warm-up', () => {
	it('runs end to end against its fixtures and a stub DB', async () => {
		await expect(warm()).resolves.toBeUndefined()
	})

	it('uses a fixture that real verification rejects once it has expired', async () => {
		const options = { clientId: WARMUP_AUDIENCE, jwks: createLocalJWKSet(WARMUP_JWKS) }
		await expect(verifyIdToken(WARMUP_ID_TOKEN, options)).rejects.toThrow()
		await expect(verifyIdToken(WARMUP_ID_TOKEN, { ...options, now: WARMUP_ISSUED_AT })).resolves.toMatchObject({
			sub: 'warmup',
		})
		await expect(verifyIdToken(WARMUP_ID_TOKEN, { ...options, clientId: 'other', now: WARMUP_ISSUED_AT })).rejects.toThrow()
	})
})
