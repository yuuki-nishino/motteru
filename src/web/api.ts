import {
	type AcceptInvitationError,
	type AdjustLotRequest,
	type ConsumeLine,
	type ItemDetailResponse,
	type ItemRequest,
	type MeResponse,
	type RestockRequest,
	type StockError,
	type StockResponse,
	acceptInvitationErrorSchema,
	categorySchema,
	createInvitationResponseSchema,
	householdResponseSchema,
	householdSchema,
	homeResponseSchema,
	inventoryResponseSchema,
	itemDetailResponseSchema,
	itemSchema,
	meResponseSchema,
	stockErrorSchema,
	stockResponseSchema,
	storeSchema,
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

async function sendNoContent(method: string, path: string): Promise<void> {
	const res = await fetch(path, { method })
	if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status}`)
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

const inFlightStockWrites = new Set<Promise<unknown>>()

function trackStockWrite<T>(write: Promise<T>): Promise<T> {
	const settled = write.then(
		() => undefined,
		() => undefined,
	)
	inFlightStockWrites.add(settled)
	void settled.then(() => inFlightStockWrites.delete(settled))
	return write
}

// A read started while a stock write is still on the wire can be answered before the write commits, so it waits for them.
const afterStockWrites = () => Promise.all([...inFlightStockWrites])

export const fetchHome = () => afterStockWrites().then(() => sendJson('GET', '/api/home', homeResponseSchema))

export const fetchInventory = () =>
	afterStockWrites().then(() => sendJson('GET', '/api/inventory', inventoryResponseSchema))

export const createItem = (request: ItemRequest) => sendJson('POST', '/api/items', itemSchema, request)

export const updateItem = (id: string, request: ItemRequest) =>
	sendJson('PUT', `/api/items/${id}`, itemSchema, request)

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

function sendStock<T>(
	method: string,
	path: string,
	schema: { parse: (value: unknown) => T },
	body: object,
): Promise<StockOutcome<T>> {
	return trackStockWrite(sendStockNow(method, path, schema, body))
}

async function sendStockNow<T>(
	method: string,
	path: string,
	schema: { parse: (value: unknown) => T },
	body: object,
): Promise<StockOutcome<T>> {
	const res = await fetch(path, {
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
	await afterStockWrites()
	const res = await fetch(`/api/items/${id}`)
	if (res.status === 404) return null
	if (!res.ok) throw new Error(`GET /api/items/:id failed: ${res.status}`)
	return itemDetailResponseSchema.parse(await res.json())
}
