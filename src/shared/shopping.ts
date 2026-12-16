import type { ShoppingEntryDto, StoreDto } from './api'
import type { StoreId } from './ids'

export const NO_STORE_LABEL = '店未設定'

export type ShoppingGroup = { storeId: StoreId | null; name: string; entries: ShoppingEntryDto[] }

export function groupByStore(entries: readonly ShoppingEntryDto[], stores: readonly StoreDto[]): ShoppingGroup[] {
	const groups: ShoppingGroup[] = stores.map((store) => ({ storeId: store.id, name: store.name, entries: [] }))
	const byStore = new Map(groups.map((group) => [group.storeId, group]))
	const unset: ShoppingGroup = { storeId: null, name: NO_STORE_LABEL, entries: [] }
	for (const entry of entries) (entry.storeId === null ? unset : (byStore.get(entry.storeId) ?? unset)).entries.push(entry)
	return [...groups, unset].filter((group) => group.entries.length > 0)
}
