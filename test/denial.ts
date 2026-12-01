import type { RouteDef } from '../src/server/routes/route'
import type { Harness } from './helpers'

type HouseholdRoute = Extract<RouteDef, { access: 'household' }>

export const householdRoutes = (table: readonly RouteDef[]): HouseholdRoute[] =>
	table.filter((r): r is HouseholdRoute => r.access === 'household')

export async function checkDenial(route: HouseholdRoute, h: Harness): Promise<string | null> {
	const cookieA = await h.loginAs({ sub: 'denial-a', email: null, name: 'A' })
	const cookieB = await h.loginAs({ sub: 'denial-b', email: null, name: 'B' })
	const cookieNone = await h.loginAs({ sub: 'denial-none', email: null, name: 'None' })
	const a = await (await h.createHouseholdAs(cookieA, 'house-of-A')).json<{ household: { id: string } }>()
	await h.createHouseholdAs(cookieB, 'house-of-B')
	const invite = await h.request('/api/invitations', h.as(cookieA, { method: 'POST' }))
	const created = await invite.json<{ id: string }>()
	const victim = { householdId: a.household.id as never, invitationId: created.id as never }
	const label = `${route.method} ${route.path}`
	const call = (cookie: string | null, path: string) =>
		h.request(path, { method: route.method, ...(cookie ? h.as(cookie) : {}) })

	const anon = await call(null, route.path)
	if (anon.status !== 401) return `${label}: anonymous got ${anon.status}, expected 401`

	const noHousehold = await call(cookieNone, route.path)
	if (noHousehold.status !== 404) return `${label}: user without household got ${noHousehold.status}, expected 404`

	if (route.denial === 'caller-scoped') {
		const res = await call(cookieB, route.path)
		const text = await res.text()
		if (text.includes(victim.householdId) || text.includes(victim.invitationId) || text.includes('house-of-A')) {
			return `${label}: response for another household leaked household A's data`
		}
		return null
	}
	const res = await call(cookieB, route.denial(victim))
	return res.status === 404 ? null : `${label}: other household's user got ${res.status}, expected 404`
}
