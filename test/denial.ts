import type { RouteDef, VictimIds } from '../src/server/routes/route'
import { type Harness, testEnv } from './helpers'

type HouseholdRoute = Extract<RouteDef, { access: 'household' }>

export const householdRoutes = (table: readonly RouteDef[]): HouseholdRoute[] =>
	table.filter((r): r is HouseholdRoute => r.access === 'household')

export async function checkDenial(route: HouseholdRoute, h: Harness): Promise<string | null> {
	const cookieA = await h.loginAs({ sub: 'denial-a', email: null, name: 'A' })
	const cookieB = await h.loginAs({ sub: 'denial-b', email: null, name: 'B' })
	const cookieNone = await h.loginAs({ sub: 'denial-none', email: null, name: 'None' })
	const a = await (await h.createHouseholdAs(cookieA, 'house-of-A')).json<{ household: { id: string } }>()
	await h.createHouseholdAs(cookieB, 'house-of-B')
	const json = { 'content-type': 'application/json' }
	const post = async <T>(path: string, body?: unknown) =>
		(await h.request(path, h.as(cookieA, { method: 'POST', headers: json, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))).json<T>()
	const invite = await post<{ id: string }>('/api/invitations')
	const inventory = await (await h.request('/api/inventory', h.as(cookieA))).json<{ categories: { id: string }[] }>()
	const [categoryId, otherCategoryId] = inventory.categories.map((category) => category.id)
	const store = await post<{ id: string }>('/api/stores', { name: 'victim-store' })
	const item = await post<{ id: string }>('/api/items', {
		name: '牛乳',
		unit: '本',
		categoryId,
		usualStoreId: store.id,
		minQuantity: null,
	})
	const stocked = await post<{ items: { itemId: string }[] }>('/api/stock/restock', {
		requestId: crypto.randomUUID(),
		itemId: item.id,
		quantity: 3,
		expiresOn: null,
	})
	const entry = await post<{ itemIds: string[] }>('/api/shopping', { lines: [{ itemId: item.id, quantity: 2 }] })
	const entryRow = await testEnv().DB.prepare('SELECT id FROM shopping_list_entry WHERE item_id = ?').bind(entry.itemIds[0]).first<{ id: string }>()
	const lotRow = await testEnv().DB.prepare('SELECT id FROM lot WHERE item_id = ?').bind(stocked.items[0]?.itemId).first<{ id: string }>()
	const victim: VictimIds = {
		householdId: a.household.id as never,
		invitationId: invite.id as never,
		categoryId: categoryId as never,
		otherCategoryId: otherCategoryId as never,
		storeId: store.id as never,
		itemId: item.id as never,
		lotId: lotRow?.id as never,
		entryId: entryRow?.id as never,
	}
	const label = `${route.method} ${route.path}`
	const body = route.denialBody?.(victim)
	const call = (cookie: string | null, path: string) =>
		h.request(path, {
			method: route.method,
			...(cookie ? h.as(cookie) : {}),
			...(body === undefined ? {} : { headers: { ...json, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }),
		})

	const anon = await call(null, route.path)
	if (anon.status !== 401) return `${label}: anonymous got ${anon.status}, expected 401`

	const noHousehold = await call(cookieNone, route.path)
	if (noHousehold.status !== 404) return `${label}: user without household got ${noHousehold.status}, expected 404`

	if (route.denial === 'caller-scoped') {
		const res = await call(cookieB, route.path)
		const text = await res.text()
		const leaked = [victim.householdId, victim.invitationId, victim.categoryId, victim.storeId, victim.itemId, victim.lotId, victim.entryId, 'house-of-A', 'victim-store']
		if (leaked.some((value) => text.includes(value))) {
			return `${label}: response for another household leaked household A's data`
		}
		return null
	}
	const res = await call(cookieB, route.denial(victim))
	return res.status === 404 ? null : `${label}: other household's user got ${res.status}, expected 404`
}
