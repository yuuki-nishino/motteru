import type { Env } from '../env'
import { googleCallback, googleLogin } from './auth'
import { createHouseholdRoute, getHouseholdRoute } from './household'
import { getMe } from './me'
import type { RouteDef } from './route'
import { testLogin } from './testLogin'

export const routes: readonly RouteDef[] = [
	{ method: 'GET', path: '/api/auth/google/login', access: 'public', handler: googleLogin },
	{ method: 'GET', path: '/api/auth/google/callback', access: 'public', handler: googleCallback },
	{ method: 'GET', path: '/api/me', access: 'user', handler: getMe },
	{ method: 'POST', path: '/api/household', access: 'user', handler: createHouseholdRoute },
	{
		method: 'GET',
		path: '/api/household',
		access: 'household',
		denial: 'caller-scoped',
		handler: getHouseholdRoute,
	},
]

const testLoginRoute: RouteDef = {
	method: 'POST',
	path: '/api/test/login',
	access: 'public',
	handler: testLogin,
}

export const buildRoutes = (env: Env): readonly RouteDef[] =>
	env.E2E_LOGIN_SECRET ? [...routes, testLoginRoute] : routes
