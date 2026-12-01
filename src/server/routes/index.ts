import type { Env } from '../env'
import { googleCallback, googleLogin, logout } from './auth'
import { createCategoryRoute, deleteCategoryRoute, renameCategoryRoute } from './categories'
import { createHouseholdRoute, getHouseholdRoute, renameHouseholdRoute } from './household'
import { acceptInvitationRoute, createInvitationRoute, revokeInvitationRoute } from './invitations'
import { archiveItemRoute, createItemRoute, getInventoryRoute, updateItemRoute } from './items'
import { getMe } from './me'
import type { RouteDef } from './route'
import { createStoreRoute, deleteStoreRoute, renameStoreRoute } from './stores'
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
	{
		method: 'GET',
		path: '/api/inventory',
		access: 'household',
		denial: 'caller-scoped',
		handler: getInventoryRoute,
	},
	{
		method: 'POST',
		path: '/api/items',
		access: 'household',
		denial: () => '/api/items',
		denialBody: (v) => ({ name: '牛乳', unit: '本', categoryId: v.categoryId, usualStoreId: null, minQuantity: null }),
		handler: createItemRoute,
	},
	{
		method: 'PUT',
		path: '/api/items/:id',
		access: 'household',
		denial: (v) => `/api/items/${v.itemId}`,
		denialBody: (v) => ({ name: '牛乳', unit: '本', categoryId: v.otherCategoryId, usualStoreId: null, minQuantity: null }),
		handler: updateItemRoute,
	},
	{
		method: 'DELETE',
		path: '/api/items/:id',
		access: 'household',
		denial: (v) => `/api/items/${v.itemId}`,
		handler: archiveItemRoute,
	},
	{
		method: 'POST',
		path: '/api/categories',
		access: 'household',
		denial: 'caller-scoped',
		denialBody: () => ({ name: '果物' }),
		handler: createCategoryRoute,
	},
	{
		method: 'PATCH',
		path: '/api/categories/:id',
		access: 'household',
		denial: (v) => `/api/categories/${v.categoryId}`,
		denialBody: () => ({ name: '果物' }),
		handler: renameCategoryRoute,
	},
	{
		method: 'DELETE',
		path: '/api/categories/:id',
		access: 'household',
		denial: (v) => `/api/categories/${v.categoryId}?moveTo=${v.otherCategoryId}`,
		handler: deleteCategoryRoute,
	},
	{
		method: 'POST',
		path: '/api/stores',
		access: 'household',
		denial: 'caller-scoped',
		denialBody: () => ({ name: 'スーパーA' }),
		handler: createStoreRoute,
	},
	{
		method: 'PATCH',
		path: '/api/stores/:id',
		access: 'household',
		denial: (v) => `/api/stores/${v.storeId}`,
		denialBody: () => ({ name: 'スーパーB' }),
		handler: renameStoreRoute,
	},
	{
		method: 'DELETE',
		path: '/api/stores/:id',
		access: 'household',
		denial: (v) => `/api/stores/${v.storeId}`,
		handler: deleteStoreRoute,
	},
]

const testRoutes: readonly RouteDef[] = [
	{ method: 'POST', path: '/api/test/login', access: 'public', handler: testLogin },
	{ method: 'POST', path: '/api/test/invitations/expire', access: 'public', handler: expireInvitation },
]

export const buildRoutes = (env: Env): readonly RouteDef[] =>
	env.E2E_LOGIN_SECRET ? [...routes, ...testRoutes] : routes
