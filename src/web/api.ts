import { type MeResponse, meResponseSchema } from '../shared/api'

export type MeResult = { kind: 'unauthenticated' } | { kind: 'ok'; me: MeResponse }

export async function fetchMe(): Promise<MeResult> {
	const res = await fetch('/api/me')
	if (res.status === 401) return { kind: 'unauthenticated' }
	if (!res.ok) throw new Error(`GET /api/me failed: ${res.status}`)
	return { kind: 'ok', me: meResponseSchema.parse(await res.json()) }
}

export async function createHousehold(name: string): Promise<MeResponse> {
	const res = await fetch('/api/household', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ name }),
	})
	if (res.status === 409) return fetchMeOrThrow()
	if (!res.ok) throw new Error(`POST /api/household failed: ${res.status}`)
	return meResponseSchema.parse(await res.json())
}

async function fetchMeOrThrow(): Promise<MeResponse> {
	const result = await fetchMe()
	if (result.kind !== 'ok') throw new Error('session lost')
	return result.me
}
