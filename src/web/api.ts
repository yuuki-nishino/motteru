import {
	type AcceptInvitationError,
	type AdjustLotRequest,
	type ConsumeLine,
	type ExpiryEstimateResponse,
	type ItemDetailResponse,
	type ItemRequest,
	type MeResponse,
	type RestockRequest,
	type ShoppingError,
	type ShoppingLine,
	type StockError,
	type StockResponse,
	acceptInvitationErrorSchema,
	addToShoppingResponseSchema,
	categorySchema,
	createInvitationResponseSchema,
	expiryEstimateResponseSchema,
	householdResponseSchema,
	householdSchema,
	homeResponseSchema,
	inventoryResponseSchema,
	itemDetailResponseSchema,
	itemSchema,
	meResponseSchema,
	shoppingErrorSchema,
	shoppingResponseSchema,
	stockErrorSchema,
	stockResponseSchema,
	storeSchema,
} from '../shared/api'
import {
	type AiUsageResponse,
	type ApplyProposalRequest,
	type ProposalResponse,
	type ReceiptProposalResponse,
	aiUsageResponseSchema,
	proposalResponseSchema,
	receiptProposalResponseSchema,
} from '../shared/proposalApi'

const inFlightWrites = new Set<Promise<unknown>>()

// A read started while a write is still on the wire can be answered before the write commits,
// so every GET waits for the writes in flight. Only the fetch itself is tracked, so a read
// issued after a write's response (its own reload, the 409 recovery) never waits on that write.
function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
	if ((init.method ?? 'GET') === 'GET') {
		return Promise.all([...inFlightWrites]).then(() => fetch(path, init))
	}
	const write = fetch(path, init)
	const settled = write.then(
		() => undefined,
		() => undefined,
	)
	inFlightWrites.add(settled)
	void settled.then(() => inFlightWrites.delete(settled))
	return write
}

export type MeResult = { kind: 'unauthenticated' } | { kind: 'ok'; me: MeResponse }

export async function fetchMe(): Promise<MeResult> {
	const res = await apiFetch('/api/me')
	if (res.status === 401) return { kind: 'unauthenticated' }
	if (!res.ok) throw new Error(`GET /api/me failed: ${res.status}`)
	return { kind: 'ok', me: meResponseSchema.parse(await res.json()) }
}

export async function createHousehold(name: string): Promise<MeResponse> {
	const res = await apiFetch('/api/household', {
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
	const res = await apiFetch(path, {
		method,
		headers: body === undefined ? undefined : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
	})
	if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status}`)
	return schema.parse(await res.json())
}

async function sendNoContent(method: string, path: string): Promise<void> {
	const res = await apiFetch(path, { method })
	if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status}`)
}

export const fetchHousehold = () => sendJson('GET', '/api/household', householdResponseSchema)

export const renameHousehold = (name: string) => sendJson('PATCH', '/api/household', householdSchema, { name })

export const createInvitation = () =>
	sendJson('POST', '/api/invitations', createInvitationResponseSchema)

export async function revokeInvitation(id: string): Promise<void> {
	const res = await apiFetch(`/api/invitations/${id}`, { method: 'DELETE' })
	if (!res.ok && res.status !== 409) throw new Error(`DELETE /api/invitations failed: ${res.status}`)
}

export async function logout(): Promise<void> {
	const res = await apiFetch('/api/auth/logout', { method: 'POST' })
	if (!res.ok) throw new Error(`POST /api/auth/logout failed: ${res.status}`)
}

export type AcceptOutcome =
	| { kind: 'joined'; me: MeResponse }
	| { kind: 'refused'; error: AcceptInvitationError }

export async function acceptInvitation(token: string): Promise<AcceptOutcome> {
	const res = await apiFetch(`/api/invitations/${encodeURIComponent(token)}/accept`, { method: 'POST' })
	if (res.ok) return { kind: 'joined', me: meResponseSchema.parse(await res.json()) }
	if (res.status === 404 || res.status === 409) {
		const parsed = acceptInvitationErrorSchema.safeParse(await res.json().catch(() => null))
		if (parsed.success) return { kind: 'refused', error: parsed.data }
	}
	throw new Error(`POST /api/invitations/:token/accept failed: ${res.status}`)
}

export const fetchHome = () => sendJson('GET', '/api/home', homeResponseSchema)

export const fetchInventory = () => sendJson('GET', '/api/inventory', inventoryResponseSchema)

export const createItem = (request: ItemRequest) => sendJson('POST', '/api/items', itemSchema, request)

export const updateItem = (id: string, request: ItemRequest) =>
	sendJson('PUT', `/api/items/${id}`, itemSchema, request)

export const changeItemStore = (id: string, usualStoreId: string | null) =>
	sendJson('PUT', `/api/items/${id}/store`, itemSchema, { usualStoreId })

export const archiveItem = (id: string) => sendNoContent('DELETE', `/api/items/${id}`)

export const createCategory = (name: string) => sendJson('POST', '/api/categories', categorySchema, { name })

export const renameCategory = (id: string, name: string) =>
	sendJson('PATCH', `/api/categories/${id}`, categorySchema, { name })

export const deleteCategory = (id: string, moveTo: string) =>
	sendNoContent('DELETE', `/api/categories/${id}?moveTo=${encodeURIComponent(moveTo)}`)

export const createStore = (name: string) => sendJson('POST', '/api/stores', storeSchema, { name })

export const renameStore = (id: string, name: string) =>
	sendJson('PATCH', `/api/stores/${id}`, storeSchema, { name })

export const deleteStore = (id: string) => sendNoContent('DELETE', `/api/stores/${id}`)

export type StockOutcome<T> = { kind: 'ok'; value: T } | { kind: 'refused'; error: StockError }

async function sendStock<T>(
	method: string,
	path: string,
	schema: { parse: (value: unknown) => T },
	body: object,
): Promise<StockOutcome<T>> {
	const res = await apiFetch(path, {
		method,
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }),
	})
	if (res.ok) return { kind: 'ok', value: schema.parse(await res.json()) }
	if (res.status === 404 || res.status === 409) {
		const parsed = stockErrorSchema.safeParse(await res.json().catch(() => null))
		if (parsed.success) return { kind: 'refused', error: parsed.data }
	}
	throw new Error(`${method} ${path} failed: ${res.status}`)
}

export const restock = (request: Omit<RestockRequest, 'requestId'>) =>
	sendStock<StockResponse>('POST', '/api/stock/restock', stockResponseSchema, request)

export const consume = (lines: ConsumeLine[]) =>
	sendStock<StockResponse>('POST', '/api/stock/consume', stockResponseSchema, { lines })

export const adjustLot = (lotId: string, request: Omit<AdjustLotRequest, 'requestId'>) =>
	sendStock<ItemDetailResponse>('PATCH', `/api/lots/${lotId}`, itemDetailResponseSchema, request)

export async function fetchItemDetail(id: string): Promise<ItemDetailResponse | null> {
	const res = await apiFetch(`/api/items/${id}`)
	if (res.status === 404) return null
	if (!res.ok) throw new Error(`GET /api/items/:id failed: ${res.status}`)
	return itemDetailResponseSchema.parse(await res.json())
}

export const fetchShopping = () => sendJson('GET', '/api/shopping', shoppingResponseSchema)

export const addToShopping = (lines: ShoppingLine[]) =>
	sendJson('POST', '/api/shopping', addToShoppingResponseSchema, { lines })

export const removeFromShopping = (entryId: string) => sendNoContent('DELETE', `/api/shopping/${entryId}`)

export type ShoppingOutcome = { kind: 'ok'; value: StockResponse } | { kind: 'refused'; error: ShoppingError }

export async function checkShopping(
	entryId: string,
	request: { requestId: string; quantity: number; expiresOn: string | null },
): Promise<ShoppingOutcome> {
	const path = `/api/shopping/${entryId}/check`
	const res = await apiFetch(path, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request),
	})
	if (res.ok) return { kind: 'ok', value: stockResponseSchema.parse(await res.json()) }
	if (res.status === 404 || res.status === 409) {
		const parsed = shoppingErrorSchema.safeParse(await res.json().catch(() => null))
		if (parsed.success) return { kind: 'refused', error: parsed.data }
	}
	throw new Error(`POST ${path} failed: ${res.status}`)
}

export type ProposalOutcome = { kind: 'ok'; proposal: ProposalResponse } | { kind: 'unparseable' }

// Not tracked as an in-flight write: it changes no stock, and the AI call can take seconds,
// which would hold every read behind it.
export async function createTextProposal(text: string, signal: AbortSignal): Promise<ProposalOutcome> {
	const res = await fetch('/api/proposals/text', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ text }),
		signal,
	})
	if (res.ok) return { kind: 'ok', proposal: proposalResponseSchema.parse(await res.json()) }
	if (res.status === 422) return { kind: 'unparseable' }
	throw new Error(`POST /api/proposals/text failed: ${res.status}`)
}

export type ReceiptOutcome =
	| { kind: 'ok'; proposal: ReceiptProposalResponse }
	| { kind: 'unparseable' | 'too_large' | 'unavailable' }

export async function createReceiptProposal(image: Blob, signal: AbortSignal): Promise<ReceiptOutcome> {
	const res = await fetch('/api/proposals/receipt', {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: image,
		signal,
	})
	if (res.ok) return { kind: 'ok', proposal: receiptProposalResponseSchema.parse(await res.json()) }
	if (res.status === 422) return { kind: 'unparseable' }
	if (res.status === 413) return { kind: 'too_large' }
	return { kind: 'unavailable' }
}

export async function applyProposal(request: ApplyProposalRequest): Promise<StockOutcome<StockResponse>> {
	const path = '/api/proposals/apply'
	const res = await apiFetch(path, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request),
	})
	if (res.ok) return { kind: 'ok', value: stockResponseSchema.parse(await res.json()) }
	if (res.status === 404 || res.status === 409) {
		const parsed = stockErrorSchema.safeParse(await res.json().catch(() => null))
		if (parsed.success) return { kind: 'refused', error: parsed.data }
	}
	throw new Error(`POST ${path} failed: ${res.status}`)
}

export const fetchAiUsage = (): Promise<AiUsageResponse> => sendJson('GET', '/api/ai-usage', aiUsageResponseSchema)

// シートを開くたびに1回。開発の StrictMode が effect を2回走らせても、飛んでいる間は同じ呼び出しを使う。
const estimatesInFlight = new Map<string, Promise<ExpiryEstimateResponse>>()

export function fetchExpiryEstimate(itemId: string): Promise<ExpiryEstimateResponse> {
	const pending = estimatesInFlight.get(itemId)
	if (pending) return pending
	const request = sendJson('GET', `/api/items/${itemId}/expiry-estimate`, expiryEstimateResponseSchema).finally(() =>
		estimatesInFlight.delete(itemId),
	)
	estimatesInFlight.set(itemId, request)
	return request
}
