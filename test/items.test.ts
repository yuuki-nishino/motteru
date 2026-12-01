import { beforeEach, describe, expect, it } from 'vitest'
import {
	type CategoryDto,
	type InventoryResponse,
	type ItemDto,
	type StoreDto,
	categorySchema,
	householdResponseSchema,
	inventoryResponseSchema,
	itemSchema,
	storeSchema,
} from '../src/shared/api'
import { countRows, harness, resetDb, testEnv, type Harness } from './helpers'

beforeEach(resetDb)

const json = { 'content-type': 'application/json' }

async function member(h: Harness, sub: string, householdName = `${sub}の家`) {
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

const itemRow = (id: string) =>
	testEnv().DB.prepare('SELECT category_id, usual_store_id, archived_at FROM item WHERE id = ?')
		.bind(id)
		.first<{ category_id: string; usual_store_id: string | null; archived_at: string | null }>()

describe('categories and stores', () => {
	it('appends new categories and stores after the existing ones and renames them', async () => {
		const a = await member(harness(), 'alice')
		const created = categorySchema.parse(await (await a.send('POST', '/api/categories', { name: '  果物 ' })).json())
		expect(created).toMatchObject({ name: '果物', sortOrder: 4 })
		const renamed = await a.send('PATCH', `/api/categories/${created.id}`, { name: 'くだもの' })
		expect(categorySchema.parse(await renamed.json()).name).toBe('くだもの')
		expect((await a.send('POST', '/api/categories', { name: ' ' })).status).toBe(400)

		const first = await a.store('スーパーA')
		const second = await a.store('ドラッグストアB')
		expect([first.sortOrder, second.sortOrder]).toEqual([0, 1])
		expect((await a.inventory()).stores.map((s) => s.name)).toEqual(['スーパーA', 'ドラッグストアB'])
	})

	it('GET /api/household lists the stores', async () => {
		const h = harness()
		const a = await member(h, 'alice')
		await a.store('スーパーA')
		const body = householdResponseSchema.parse(await (await a.send('GET', '/api/household')).json())
		expect(body.stores.map((s) => s.name)).toEqual(['スーパーA'])
	})

	it('deleting a category moves its items, including archived ones, to the chosen category', async () => {
		const a = await member(harness(), 'alice')
		const [from, to] = [await a.category(0), await a.category(1)]
		const kept = await a.item({ name: '牛乳', categoryId: from.id })
		const gone = await a.item({ name: '古い品目', categoryId: from.id })
		await a.send('DELETE', `/api/items/${gone.id}`)
		const bystander = await a.item({ name: '醤油', categoryId: (await a.category(2)).id })

		const res = await a.send('DELETE', `/api/categories/${from.id}?moveTo=${to.id}`)
		expect(res.status).toBe(204)
		const inventory = await a.inventory()
		expect(inventory.categories.map((c) => c.id)).not.toContain(from.id)
		expect(inventory.items.find((i) => i.id === kept.id)?.categoryId).toBe(to.id)
		expect((await itemRow(gone.id))?.category_id).toBe(to.id)
		expect(inventory.items.find((i) => i.id === bystander.id)?.categoryId).toBe(bystander.categoryId)
	})

	it('refuses to delete a category without a valid destination and changes nothing', async () => {
		const h = harness()
		const a = await member(h, 'alice')
		const b = await member(h, 'bob')
		const category = await a.category(0)
		const stray = await b.category(0)
		const milk = await a.item({ name: '牛乳', categoryId: category.id })

		expect((await a.send('DELETE', `/api/categories/${category.id}`)).status).toBe(400)
		expect((await a.send('DELETE', `/api/categories/${category.id}?moveTo=${category.id}`)).status).toBe(400)
		expect((await a.send('DELETE', `/api/categories/${category.id}?moveTo=${stray.id}`)).status).toBe(400)
		expect((await a.send('DELETE', `/api/categories/${stray.id}?moveTo=${category.id}`)).status).toBe(404)

		const inventory = await a.inventory()
		expect(inventory.categories).toHaveLength(4)
		expect(inventory.items.find((i) => i.id === milk.id)?.categoryId).toBe(category.id)
		expect((await b.inventory()).categories).toHaveLength(4)
	})

	it('deleting a store leaves its items without a store and does not touch other items', async () => {
		const a = await member(harness(), 'alice')
		const [shop, other] = [await a.store('スーパーA'), await a.store('ドラッグストアB')]
		const atShop = await a.item({ name: '牛乳', usualStoreId: shop.id })
		const atOther = await a.item({ name: '洗剤', usualStoreId: other.id })
		const archived = await a.item({ name: '古い品目', usualStoreId: shop.id })
		await a.send('DELETE', `/api/items/${archived.id}`)

		expect((await a.send('DELETE', `/api/stores/${shop.id}`)).status).toBe(204)
		const inventory = await a.inventory()
		expect(inventory.stores.map((s) => s.id)).toEqual([other.id])
		expect(inventory.items.find((i) => i.id === atShop.id)?.usualStoreId).toBeNull()
		expect(inventory.items.find((i) => i.id === atOther.id)?.usualStoreId).toBe(other.id)
		expect((await itemRow(archived.id))?.usual_store_id).toBeNull()
		expect((await a.send('DELETE', `/api/stores/${shop.id}`)).status).toBe(404)
	})
})

describe('items', () => {
	it('creates, edits and lists items with quantity 0', async () => {
		const a = await member(harness(), 'alice')
		const shop = await a.store('スーパーA')
		const category = await a.category(1)
		const created = await a.item({ name: ' 醤油 ', unit: '本', categoryId: category.id, usualStoreId: shop.id, minQuantity: 2 })
		expect(created).toMatchObject({ name: '醤油', unit: '本', categoryId: category.id, usualStoreId: shop.id, minQuantity: 2 })
		expect((await a.inventory()).items).toEqual([{ ...created, quantity: 0 }])

		const edited = await a.send('PUT', `/api/items/${created.id}`, {
			name: '薄口醤油',
			unit: '本',
			categoryId: category.id,
			usualStoreId: null,
			minQuantity: 1,
		})
		expect(itemSchema.parse(await edited.json())).toMatchObject({ name: '薄口醤油', usualStoreId: null, minQuantity: 1 })
	})

	it('clearing the minimum quantity removes the essential mark, and 0 is rejected', async () => {
		const a = await member(harness(), 'alice')
		const created = await a.item({ name: '卵', minQuantity: 2 })
		const fields = { name: '卵', unit: '個', categoryId: created.categoryId, usualStoreId: null }
		expect((await a.send('PUT', `/api/items/${created.id}`, { ...fields, minQuantity: null })).status).toBe(200)
		expect((await a.inventory()).items[0]?.minQuantity).toBeNull()
		expect((await a.send('PUT', `/api/items/${created.id}`, { ...fields, minQuantity: 0 })).status).toBe(400)
		expect((await a.send('POST', '/api/items', { ...fields, minQuantity: 1.5 })).status).toBe(400)
	})

	it('archiving hides the item, is idempotent, and blocks edits', async () => {
		const a = await member(harness(), 'alice')
		const created = await a.item({ name: '牛乳' })
		expect((await a.send('DELETE', `/api/items/${created.id}`)).status).toBe(204)
		const firstArchivedAt = (await itemRow(created.id))?.archived_at
		expect(firstArchivedAt).not.toBeNull()
		expect((await a.inventory()).items).toEqual([])
		expect((await a.send('DELETE', `/api/items/${created.id}`)).status).toBe(204)
		expect((await itemRow(created.id))?.archived_at).toBe(firstArchivedAt)
		const edit = await a.send('PUT', `/api/items/${created.id}`, {
			name: 'x',
			unit: '個',
			categoryId: created.categoryId,
			usualStoreId: null,
			minQuantity: null,
		})
		expect(edit.status).toBe(404)
	})

	it('cannot point an item at another household category or store', async () => {
		const h = harness()
		const a = await member(h, 'alice')
		const b = await member(h, 'bob')
		const own = await a.item({ name: '牛乳' })
		const foreignCategory = await b.category(0)
		const foreignStore = await b.store('Bの店')
		const fields = { name: '牛乳', unit: '本', categoryId: own.categoryId, usualStoreId: null, minQuantity: null }

		const createdWithCategory = await a.send('POST', '/api/items', { ...fields, categoryId: foreignCategory.id })
		expect([createdWithCategory.status, await createdWithCategory.json()]).toEqual([404, { error: 'categoryNotFound' }])
		const createdWithStore = await a.send('POST', '/api/items', { ...fields, usualStoreId: foreignStore.id })
		expect([createdWithStore.status, await createdWithStore.json()]).toEqual([404, { error: 'storeNotFound' }])
		const editedWithCategory = await a.send('PUT', `/api/items/${own.id}`, { ...fields, categoryId: foreignCategory.id })
		expect(editedWithCategory.status).toBe(404)
		const editedWithStore = await a.send('PUT', `/api/items/${own.id}`, { ...fields, usualStoreId: foreignStore.id })
		expect(editedWithStore.status).toBe(404)

		expect(await countRows('item')).toBe(1)
		expect((await a.inventory()).items[0]).toMatchObject({ categoryId: own.categoryId, usualStoreId: null })
	})

	it('the composite foreign keys reject a cross-household reference even when written by raw SQL', async () => {
		const h = harness()
		const a = await member(h, 'alice')
		const b = await member(h, 'bob')
		const household = (await (await a.send('GET', '/api/household')).json()) as { household: { id: string } }
		const foreignCategory = await b.category(0)
		const foreignStore = await b.store('Bの店')
		const own = await a.item({ name: '牛乳' })
		const insert = (categoryId: string, storeId: string | null) =>
			testEnv()
				.DB.prepare(
					"INSERT INTO item (id, household_id, name, unit, category_id, usual_store_id, created_at, updated_at) VALUES (?, ?, 'x', '個', ?, ?, 'now', 'now')",
				)
				.bind(crypto.randomUUID(), household.household.id, categoryId, storeId)
				.run()
		await expect(insert(foreignCategory.id, null)).rejects.toThrow(/FOREIGN KEY/i)
		await expect(insert(own.categoryId, foreignStore.id)).rejects.toThrow(/FOREIGN KEY/i)
		await expect(insert(own.categoryId, null)).resolves.toBeDefined()
	})

	it('barcode is unique within a household only when set', async () => {
		const h = harness()
		const a = await member(h, 'alice')
		const b = await member(h, 'bob')
		const x = await a.item({ name: 'X' })
		const y = await a.item({ name: 'Y' })
		const z = await b.item({ name: 'Z' })
		const setBarcode = (id: string, barcode: string | null) =>
			testEnv().DB.prepare('UPDATE item SET barcode = ? WHERE id = ?').bind(barcode, id).run()
		await setBarcode(x.id, '4901234567894')
		await expect(setBarcode(y.id, '4901234567894')).rejects.toThrow(/UNIQUE/i)
		await expect(setBarcode(z.id, '4901234567894')).resolves.toBeDefined()
		await expect(setBarcode(y.id, null)).resolves.toBeDefined()
	})

	it('GET /api/inventory shows only the callers household', async () => {
		const h = harness()
		const a = await member(h, 'alice')
		const b = await member(h, 'bob')
		await a.item({ name: 'Aの品目' })
		await b.item({ name: 'Bの品目' })
		await b.store('Bの店')
		const seen = await a.inventory()
		expect(seen.items.map((i) => i.name)).toEqual(['Aの品目'])
		expect(seen.stores).toEqual([])
	})
})
