import { beforeEach, describe, expect, it } from 'vitest'
import { routes } from '../src/server/routes'
import type { RouteDef } from '../src/server/routes/route'
import { checkDenial, householdRoutes } from './denial'
import { harness, resetDb } from './helpers'

beforeEach(resetDb)

describe('household route denial (generated from the route table)', () => {
	it('covers at least one household route', () => {
		expect(householdRoutes(routes).length).toBeGreaterThan(0)
	})

	for (const route of householdRoutes(routes)) {
		it(`${route.method} ${route.path} denies anonymous, household-less and other-household callers`, async () => {
			expect(await checkDenial(route, harness())).toBeNull()
		})
	}
})

describe('the denial generator itself', () => {
	const leakyCallerScoped: RouteDef = {
		method: 'GET',
		path: '/api/leaky/mine',
		access: 'household',
		denial: 'caller-scoped',
		handler: async (c) => {
			const first = await c.env.DB.prepare('SELECT id, name FROM household ORDER BY created_at LIMIT 1').first<{ id: string; name: string }>()
			return c.json(first)
		},
	}
	const leakyByPath: RouteDef = {
		method: 'GET',
		path: '/api/leaky/:id',
		access: 'household',
		denial: (v) => `/api/leaky/${v.householdId}`,
		handler: (c) => c.json({ ok: true }),
	}
	const guardedByPath: RouteDef = {
		method: 'GET',
		path: '/api/guarded/:id',
		access: 'household',
		denial: (v) => `/api/guarded/${v.householdId}`,
		handler: (c, scope) =>
			c.req.param('id') === scope.householdId ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404),
	}

	it('reports a route that answers for another household', async () => {
		const result = await checkDenial(leakyByPath as never, harness({ table: [...routes, leakyByPath] }))
		expect(result).toMatch(/expected 404/)
	})

	it('reports a caller-scoped route that returns another household data', async () => {
		const result = await checkDenial(leakyCallerScoped as never, harness({ table: [...routes, leakyCallerScoped] }))
		expect(result).toMatch(/leaked/)
	})

	it('passes a route that checks the scope', async () => {
		const result = await checkDenial(guardedByPath as never, harness({ table: [...routes, guardedByPath] }))
		expect(result).toBeNull()
	})
})

