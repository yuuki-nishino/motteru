import { env as workerEnv } from 'cloudflare:workers'
import type { AiCall, AiClient, AiReply, Transcriber } from '../src/server/ai/model'
import type { GoogleClaims, GoogleOidc } from '../src/server/auth/oidc'
import { createApp, defaultDeps } from '../src/server/app'
import type { Deps } from '../src/server/app-env'
import type { Env } from '../src/server/env'
import type { RouteDef } from '../src/server/routes/route'

export const testEnv = (overrides: Partial<Env> = {}): Env => ({
	DB: workerEnv.DB,
	GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
	GOOGLE_CLIENT_SECRET: 'test-client-secret',
	...overrides,
})

export async function resetDb() {
	for (const table of ['lab_voice_result', 'ai_usage', 'shopping_list_entry', 'stock_event_line', 'stock_event', 'lot', 'item', 'store', 'invitation', 'session', 'category', 'membership', 'household', 'identity', 'user']) {
		await workerEnv.DB.prepare(`DELETE FROM ${table}`).run()
	}
}

export const countRows = async (table: string) =>
	(await workerEnv.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0

export function fakeOidc(claims: () => GoogleClaims): GoogleOidc {
	return {
		authorizationUrl: (redirectUri, state, codeVerifier) =>
			new URL(
				`https://accounts.example/auth?redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}&verifier=${codeVerifier}`,
			),
		exchange: async () => claims(),
	}
}

export const emptyProposal = '{"operations":[]}'

export type FakeAi = AiClient & { calls: AiCall[] }

export function fakeAi(reply: string | ((call: AiCall) => string) = emptyProposal, tokens = { inputTokens: 1000, outputTokens: 100 }): FakeAi {
	const calls: AiCall[] = []
	const client = async (call: AiCall): Promise<AiReply> => {
		calls.push(call)
		return { text: typeof reply === 'string' ? reply : reply(call), ...tokens, model: 'gpt-6-luna' }
	}
	return Object.assign(client, { calls })
}

export type FakeTranscriber = Transcriber & { calls: { contentType: string; seconds: number; size: number }[] }

export function fakeTranscriber(text = '牛乳を買った'): FakeTranscriber {
	const calls: FakeTranscriber['calls'] = []
	const client: Transcriber = async (clip) => {
		calls.push({ contentType: clip.contentType, seconds: clip.seconds, size: clip.bytes.byteLength })
		return { text, inputTokens: 120, outputTokens: 10, model: 'gpt-transcribe', ms: 321 }
	}
	return Object.assign(client, { calls })
}

export type Harness = ReturnType<typeof harness>

export function harness(
	options: { env?: Partial<Env>; table?: readonly RouteDef[]; claims?: GoogleClaims; now?: () => Date; ai?: AiClient; transcribe?: Transcriber } = {},
) {
	const env = testEnv(options.env)
	let claims: GoogleClaims = options.claims ?? { sub: 'sub-1', email: 'a@example.com', name: 'Alice' }
	const ai = options.ai ?? fakeAi()
	const deps: Deps = { ...defaultDeps, oidc: () => fakeOidc(() => claims), ai: () => ai, transcribe: () => options.transcribe ?? fakeTranscriber(), now: options.now ?? defaultDeps.now }
	const app = createApp(env, deps, options.table)
	const request = (path: string, init?: RequestInit) => app.request(`http://localhost${path}`, init, env)

	const cookieHeader = (res: Response, name: string) => {
		const found = res.headers
			.getSetCookie()
			.map((c) => c.split(';')[0] ?? '')
			.find((c) => c.startsWith(`${name}=`))
		return found
	}

	async function loginAs(next: GoogleClaims): Promise<string> {
		claims = next
		const start = await request('/api/auth/google/login')
		const oidcCookie = cookieHeader(start, 'motteru_oidc')
		const state = new URL(start.headers.get('location') ?? '').searchParams.get('state')
		const callback = await request(`/api/auth/google/callback?code=abc&state=${state}`, {
			headers: { cookie: oidcCookie ?? '' },
		})
		const session = cookieHeader(callback, 'motteru_session')
		if (!session) throw new Error(`login failed: ${callback.status} ${callback.headers.get('location')}`)
		return session
	}

	const as = (cookie: string, init: RequestInit = {}): RequestInit => ({
		...init,
		headers: { ...(init.headers as Record<string, string> | undefined), cookie },
	})

	const createHouseholdAs = (cookie: string, name: string) =>
		request(
			'/api/household',
			as(cookie, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name }),
			}),
		)

	return { env, request, loginAs, as, createHouseholdAs, cookieHeader }
}
