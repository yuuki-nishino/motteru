import type { ShoppingEntryDto, StoreDto } from './api'
import type { Instant, StoreId } from './ids'
import { todayInTokyo } from './stock'

export const NO_STORE_LABEL = '店未設定'

export type ShoppingGroup = { storeId: StoreId | null; name: string; entries: ShoppingEntryDto[] }

export function groupByStore(entries: readonly ShoppingEntryDto[], stores: readonly StoreDto[]): ShoppingGroup[] {
	const groups: ShoppingGroup[] = stores.map((store) => ({ storeId: store.id, name: store.name, entries: [] }))
	const byStore = new Map(groups.map((group) => [group.storeId, group]))
	const unset: ShoppingGroup = { storeId: null, name: NO_STORE_LABEL, entries: [] }
	for (const entry of entries) (entry.storeId === null ? unset : (byStore.get(entry.storeId) ?? unset)).entries.push(entry)
	return unset.entries.length > 0 || groups.length > 0 ? [...groups, unset] : groups
}

export function boughtLabel(boughtAt: Instant, boughtBy: string | null): string {
	const day = todayInTokyo(new Date(boughtAt)).slice(5).replace('-', '/')
	return boughtBy ? `${day} 購入済・${boughtBy}` : `${day} 購入済`
}
