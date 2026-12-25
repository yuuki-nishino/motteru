import type { Env } from '../env'
import { googleCallback, googleLogin, logout } from './auth'
import { createCategoryRoute, deleteCategoryRoute, renameCategoryRoute } from './categories'
import { getHomeRoute } from './home'
import { createHouseholdRoute, getHouseholdRoute, renameHouseholdRoute } from './household'
import { acceptInvitationRoute, createInvitationRoute, revokeInvitationRoute } from './invitations'
import { archiveItemRoute, changeItemStoreRoute, createItemRoute, getExpiryEstimateRoute, getInventoryRoute, getItemRoute, updateItemRoute } from './items'
import { getMe } from './me'
import { aiUsageRoute, applyProposalRoute, receiptProposalRoute, textProposalRoute } from './proposals'
import type { RouteDef } from './route'
import { addToShoppingRoute, checkShoppingRoute, getShoppingRoute, removeFromShoppingRoute } from './shopping'
import { adjustLotRoute, consumeRoute, restockRoute } from './stock'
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
		path: '/api/home',
		access: 'household',
		denial: 'caller-scoped',
		handler: getHomeRoute,
	},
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
		method: 'GET',
		path: '/api/items/:id',
		access: 'household',
		denial: (v) => `/api/items/${v.itemId}`,
		handler: getItemRoute,
	},
	{
		method: 'GET',
		path: '/api/items/:id/expiry-estimate',
		access: 'household',
		denial: (v) => `/api/items/${v.itemId}/expiry-estimate`,
		handler: getExpiryEstimateRoute,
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
		method: 'PUT',
		path: '/api/items/:id/store',
		access: 'household',
		denial: (v) => `/api/items/${v.itemId}/store`,
		denialBody: (v) => ({ usualStoreId: v.storeId }),
		handler: changeItemStoreRoute,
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
		path: '/api/stock/restock',
		access: 'household',
		denial: () => '/api/stock/restock',
		denialBody: (v) => ({ requestId: crypto.randomUUID(), itemId: v.itemId, quantity: 1, expiresOn: null }),
		handler: restockRoute,
	},
	{
		method: 'POST',
		path: '/api/stock/consume',
		access: 'household',
		denial: () => '/api/stock/consume',
		denialBody: (v) => ({ requestId: crypto.randomUUID(), lines: [{ itemId: v.itemId, quantity: 1 }] }),
		handler: consumeRoute,
	},
	{
		method: 'PATCH',
		path: '/api/lots/:id',
		access: 'household',
		denial: (v) => `/api/lots/${v.lotId}`,
		denialBody: () => ({ requestId: crypto.randomUUID(), remaining: 1, expiresOn: null }),
		handler: adjustLotRoute,
	},
	{
		method: 'GET',
		path: '/api/shopping',
		access: 'household',
		denial: 'caller-scoped',
		handler: getShoppingRoute,
	},
	{
		method: 'POST',
		path: '/api/shopping',
		access: 'household',
		denial: () => '/api/shopping',
		denialBody: (v) => ({ lines: [{ itemId: v.itemId, quantity: 1 }] }),
		handler: addToShoppingRoute,
	},
	{
		method: 'DELETE',
		path: '/api/shopping/:id',
		access: 'household',
		denial: (v) => `/api/shopping/${v.entryId}`,
		handler: removeFromShoppingRoute,
	},
	{
		method: 'POST',
		path: '/api/shopping/:id/check',
		access: 'household',
		denial: (v) => `/api/shopping/${v.entryId}/check`,
		denialBody: () => ({ requestId: crypto.randomUUID(), quantity: 1, expiresOn: null }),
		handler: checkShoppingRoute,
	},
	{
		method: 'POST',
		path: '/api/proposals/text',
		access: 'household',
		denial: 'caller-scoped',
		denialBody: () => ({ text: '牛乳を買った' }),
		handler: textProposalRoute,
	},
	{
		method: 'POST',
		path: '/api/proposals/receipt',
		access: 'household',
		denial: 'caller-scoped',
		handler: receiptProposalRoute,
	},
	{
		method: 'POST',
		path: '/api/proposals/apply',
		access: 'household',
		denial: () => '/api/proposals/apply',
		denialBody: (v) => ({
			requestId: crypto.randomUUID(),
			source: 'text',
			newItems: [],
			operations: [{ kind: 'consume', itemId: v.itemId, amount: { quantity: 1 } }],
		}),
		handler: applyProposalRoute,
	},
	{
		method: 'GET',
		path: '/api/ai-usage',
		access: 'household',
		denial: 'caller-scoped',
		handler: aiUsageRoute,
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

export const buildRoutes = (env: Env): readonly RouteDef[] => [
	...routes,
	...(env.E2E_LOGIN_SECRET ? testRoutes : []),
]
