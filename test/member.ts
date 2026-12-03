import { expect } from 'vitest'
import {
	type CategoryDto,
	type InventoryResponse,
	type ItemDto,
	type StoreDto,
	inventoryResponseSchema,
	itemSchema,
	storeSchema,
} from '../src/shared/api'
import type { Harness } from './helpers'

export const json = { 'content-type': 'application/json' }

export async function member(h: Harness, sub: string, householdName = `${sub}の家`) {
	const cookie = await h.loginAs({ sub, email: null, name: sub })
	await h.createHouseholdAs(cookie, householdName)
	const send = (method: string, path: string, body?: unknown) =>
		h.request(path, h.as(cookie, { method, headers: json, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
	const inventory = async (): Promise<InventoryResponse> =>
		inventoryResponseSchema.parse(await (await send('GET', '/api/inventory')).json())
	const category = async (index: number) => (await inventory()).categories[index] as CategoryDto
	const store = async (name: string): Promise<StoreDto> =>
		storeSchema.parse(await (await send('POST', '/api/stores', { name })).json())
	const item = async (fields: Partial<Omit<ItemDto, 'id'>> & { name: string }): Promise<ItemDto> => {
		const res = await send('POST', '/api/items', {
			unit: '個',
			categoryId: (await category(0)).id,
			usualStoreId: null,
			minQuantity: null,
			...fields,
		})
		expect(res.status).toBe(201)
		return itemSchema.parse(await res.json())
	}
	return { cookie, send, inventory, category, store, item }
}
