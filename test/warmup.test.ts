import { createLocalJWKSet } from 'jose'
import { describe, expect, it } from 'vitest'
import { verifyIdToken } from '../src/server/auth/oidc'
import { warm } from '../src/server/warmup'
import { createStubD1 } from '../src/server/warmupDb'
import { WARMUP_AUDIENCE, WARMUP_ID_TOKEN, WARMUP_ISSUED_AT, WARMUP_JWKS } from '../src/server/warmupFixture'
import { createApp } from '../src/server/app'
import type { Env } from '../src/server/env'

describe('startup warm-up', () => {
	it('runs end to end against its fixtures and a stub DB', async () => {
		await expect(warm()).resolves.toBeUndefined()
	})

	it('also runs through the staging row meter', async () => {
		const d1 = createStubD1()
		const env = { DB: d1, EXPOSE_D1_ROWS: '1' } as Env
		await expect(warm(env, createApp(env), d1)).resolves.toBeUndefined()
	})

	it('reaches the writes of the text and apply routes, not just the reads', async () => {
		const seen: string[] = []
		const d1 = createStubD1((sql) => seen.push(sql))
		const env = { DB: d1 } as Env
		await warm(env, createApp(env), d1)
		for (const statement of [
			'insert into "ai_usage"',
			'insert into "stock_event"',
			'insert into "lot"',
			'update "lot"',
			'insert into "shopping_list_entry"',
			'from "shopping_list_entry"',
			'from "lot" where',
		]) {
			expect(seen.some((sql) => sql.includes(statement)), statement).toBe(true)
		}
	})

	it('reports a failing step instead of hiding it', async () => {
		const broken = createStubD1()
		broken.prepare = () => {
			throw new Error('boom')
		}
		const env = { DB: broken } as Env
		await expect(warm(env, createApp(env), broken)).rejects.toThrow('warm-up failed')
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
