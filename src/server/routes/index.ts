import type { Env } from '../env'
import { googleCallback, googleLogin, logout } from './auth'
import { createHouseholdRoute, getHouseholdRoute, renameHouseholdRoute } from './household'
import { acceptInvitationRoute, createInvitationRoute, revokeInvitationRoute } from './invitations'
import { getMe } from './me'
import type { RouteDef } from './route'
import { testLogin } from './testLogin'
import { expireInvitation } from './testInvitations'

export const routes: readonly RouteDef[] = [
	{ method: 'GET', path: '/api/auth/google/login', access: 'public', handler: googleLogin },
	{ method: 'GET', path: '/api/auth/google/callback', access: 'public', handler: googleCallback },
	{ method: 'POST', path: '/api/auth/logout', access: 'public', handler: logout },
	{ method: 'GET', path: '/api/me', access: 'user', handler: getMe },
	{ method: 'POST', path: '/api/household', access: 'user', handler: createHouseholdRoute },
	{
		method: 'GET',
		path: '/api/household',
		access: 'household',
		denial: 'caller-scoped',
		handler: getHouseholdRoute,
	},
	{
		method: 'PATCH',
		path: '/api/household',
		access: 'household',
		denial: 'caller-scoped',
		handler: renameHouseholdRoute,
	},
	{
		method: 'POST',
		path: '/api/invitations',
		access: 'household',
		denial: 'caller-scoped',
		handler: createInvitationRoute,
	},
	{
		method: 'DELETE',
		path: '/api/invitations/:id',
		access: 'household',
		denial: (v) => `/api/invitations/${v.invitationId}`,
		handler: revokeInvitationRoute,
	},
	{ method: 'POST', path: '/api/invitations/:token/accept', access: 'user', handler: acceptInvitationRoute },
]

const testRoutes: readonly RouteDef[] = [
	{ method: 'POST', path: '/api/test/login', access: 'public', handler: testLogin },
	{ method: 'POST', path: '/api/test/invitations/expire', access: 'public', handler: expireInvitation },
]

export const buildRoutes = (env: Env): readonly RouteDef[] =>
	env.E2E_LOGIN_SECRET ? [...routes, ...testRoutes] : routes
