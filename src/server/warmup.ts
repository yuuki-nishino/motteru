import { createLocalJWKSet } from 'jose'
import { stockResponseSchema } from '../shared/api'
import type { IdFactory } from '../shared/ids'
import { applyProposalRequestSchema, proposalResponseSchema, textProposalRequestSchema } from '../shared/proposalApi'
import { todayInTokyo } from '../shared/stock'
import { proposeText } from './ai/proposeText'
import { createApp } from './app'
import { upsertGoogleUser } from './auth/identity'
import { verifyIdToken } from './auth/oidc'
import { scopeFor } from './auth/scope'
import { findPrincipal } from './auth/session'
import { applyProposal } from './commands/applyProposal'
import { createDb } from './db/client'
import { meterD1 } from './db/meter'
import { getHome } from './db/repo/home'
import { getInventory } from './db/repo/inventory'
import { getShopping } from './db/repo/shopping'
import type { Env } from './env'
import { createStubD1 } from './warmupDb'
import {
	WARMUP_APPLY_BODY,
	WARMUP_AUDIENCE,
	WARMUP_ID_TOKEN,
	WARMUP_ISSUED_AT,
	WARMUP_JWKS,
	WARMUP_TEXT_REPLY,
} from './warmupFixture'

// グローバルスコープでは乱数を使えない。ID は数えて作る。
const warmupIds = ((): IdFactory => {
	let n = 0
	const next = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` as never
	return { aiUsage: next, item: next, lot: next, shoppingEntry: next, stockEvent: next }
})()

const stubD1 = createStubD1()

// ステップごとに失敗を集める。1つ失敗しても残りは走らせる。
async function steps(list: readonly (readonly [string, () => Promise<unknown>])[]) {
	const failures: unknown[] = []
	for (const [name, step] of list) {
		try {
			await step()
		} catch (error) {
			failures.push(new Error(`warm-up step "${name}" failed`, { cause: error }))
		}
	}
	if (failures.length) throw new AggregateError(failures, 'warm-up failed')
}

export async function warm(
	env: Env = { DB: stubD1 } as Env,
	app: ReturnType<typeof createApp> = createApp(env),
	d1: D1Database = stubD1,
) {
	// app.ts と同じに、ステージングだけは D1 を行数メーターで包む。
	const db = createDb(env.EXPOSE_D1_ROWS === '1' ? meterD1(d1).d1 : d1)
	const now = WARMUP_ISSUED_AT
	const scope = async () => {
		const principal = await findPrincipal(db, 'warmup', now)
		const found = principal && scopeFor(principal)
		if (!found) throw new Error('the stub DB has no household')
		return found
	}
	// このスコープでは Response と本文つきの Request を作れない。Hono 経由ではなく、ルートが呼ぶ関数を直接通す。
	const match = (method: string, path: string) => {
		if (app.router.match(method, path)[0].length === 0) throw new Error(`no route for ${method} ${path}`)
	}

	await steps([
		[
			'login',
			async () => {
				const claims = await verifyIdToken(WARMUP_ID_TOKEN, {
					clientId: WARMUP_AUDIENCE,
					jwks: createLocalJWKSet(WARMUP_JWKS),
					now,
				})
				await upsertGoogleUser(db, claims, now)
				match('GET', '/api/auth/google/callback')
			},
		],
		[
			'session routes',
			async () => {
				const found = await scope()
				match('GET', '/api/me')
				match('GET', '/api/home')
				match('GET', '/api/inventory')
				match('GET', '/api/shopping')
				match('POST', '/api/proposals/text')
				match('POST', '/api/proposals/apply')
				JSON.stringify(await getHome(db, found, todayInTokyo(now)))
				JSON.stringify(await getInventory(db, found))
				JSON.stringify(await getShopping(db, found, now))
			},
		],
		[
			'text proposal',
			async () => {
				const input = textProposalRequestSchema.parse({ text: '牛乳を2本買った。卵を1パック使った。' })
				const ai = async () => ({ text: WARMUP_TEXT_REPLY, inputTokens: 0, outputTokens: 0, model: 'warmup' })
				const result = await proposeText(db, await scope(), ai, input.text, now, warmupIds)
				if (result.kind !== 'ok') throw new Error(`proposeText returned ${result.kind}`)
				JSON.stringify(proposalResponseSchema.parse(result.response))
			},
		],
		[
			'apply proposal',
			async () => {
				const input = applyProposalRequestSchema.parse(WARMUP_APPLY_BODY)
				const result = await applyProposal(db, await scope(), input, now, warmupIds)
				if (result.kind !== 'ok') throw new Error(`applyProposal returned ${result.kind}`)
				JSON.stringify(stockResponseSchema.parse({ items: result.items }))
			},
		],
	])
}
