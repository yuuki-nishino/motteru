import {
	type AcceptInvitationError,
	type MeResponse,
	acceptInvitationErrorSchema,
	createInvitationResponseSchema,
	householdResponseSchema,
	householdSchema,
	meResponseSchema,
} from '../shared/api'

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
	if (res.status === 409) {
		const current = await fetchMe()
		if (current.kind !== 'ok') throw new Error('session lost')
		return current.me
	}
	if (!res.ok) throw new Error(`POST /api/household failed: ${res.status}`)
	return meResponseSchema.parse(await res.json())
}

async function sendJson<T>(
	method: string,
	path: string,
	schema: { parse: (value: unknown) => T },
	body?: unknown,
): Promise<T> {
	const res = await fetch(path, {
		method,
		headers: body === undefined ? undefined : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
	})
	if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status}`)
	return schema.parse(await res.json())
}

export const fetchHousehold = () => sendJson('GET', '/api/household', householdResponseSchema)

export const renameHousehold = (name: string) => sendJson('PATCH', '/api/household', householdSchema, { name })

export const createInvitation = () =>
	sendJson('POST', '/api/invitations', createInvitationResponseSchema)

export async function revokeInvitation(id: string): Promise<void> {
	const res = await fetch(`/api/invitations/${id}`, { method: 'DELETE' })
	if (!res.ok && res.status !== 409) throw new Error(`DELETE /api/invitations failed: ${res.status}`)
}

export async function logout(): Promise<void> {
	const res = await fetch('/api/auth/logout', { method: 'POST' })
	if (!res.ok) throw new Error(`POST /api/auth/logout failed: ${res.status}`)
}

export type AcceptOutcome =
	| { kind: 'joined'; me: MeResponse }
	| { kind: 'refused'; error: AcceptInvitationError }

export async function acceptInvitation(token: string): Promise<AcceptOutcome> {
	const res = await fetch(`/api/invitations/${encodeURIComponent(token)}/accept`, { method: 'POST' })
	if (res.ok) return { kind: 'joined', me: meResponseSchema.parse(await res.json()) }
	if (res.status === 404 || res.status === 409) {
		const parsed = acceptInvitationErrorSchema.safeParse(await res.json().catch(() => null))
		if (parsed.success) return { kind: 'refused', error: parsed.data }
	}
	throw new Error(`POST /api/invitations/:token/accept failed: ${res.status}`)
}
