import { WARMUP_HOUSEHOLD_ID, WARMUP_ITEM_IDS, WARMUP_USER_ID } from './warmupFixture'

// 起動時のウォームアップが使う、I/O のない D1。クエリの文字列で返す行を選ぶ。知らないクエリは空の結果を返す。
// 行は drizzle が選んだ列の順に並べる。

type Row = readonly unknown[]

const NOW = '2026-01-01T00:00:00.000Z'
const [MILK, EGG, SPINACH, RICE, TISSUE] = WARMUP_ITEM_IDS
const CATEGORY = '00000000-0000-4000-9000-0000000000d1'
const STORE = '00000000-0000-4000-9000-0000000000d2'

const rows: readonly { when: (sql: string) => boolean; rows: readonly Row[] }[] = [
	{ when: (sql) => sql.includes('from "identity"'), rows: [['warmup']] },
	{
		when: (sql) => sql.includes('from "session"'),
		rows: [[WARMUP_USER_ID, 'ウォームアップ', WARMUP_HOUSEHOLD_ID, 'ウォームアップの家', 'Asia/Tokyo']],
	},
	{
		when: (sql) => sql.includes('"category_name"'),
		rows: [[MILK, '牛乳', '乳製品'], [EGG, '卵', '卵'], [SPINACH, 'ほうれん草', '野菜'], [RICE, '米', '主食'], [TISSUE, 'ティッシュ', '日用品']],
	},
	{
		when: (sql) => sql.includes('"usual_store_name"'),
		rows: [[MILK, '牛乳', 2, 1, 'スーパー', false], [EGG, '卵', 6, null, null, false], [SPINACH, 'ほうれん草', 1, null, null, false], [RICE, '米', 1, 1, null, true], [TISSUE, 'ティッシュ', 0, 2, null, false]],
	},
	{
		when: (sql) => sql.startsWith('select "id", "name", "min_quantity" from "item"'),
		rows: [[MILK, '牛乳', 1], [EGG, '卵', null], [SPINACH, 'ほうれん草', null], [RICE, '米', 1], [TISSUE, 'ティッシュ', 2]],
	},
	{
		when: (sql) => sql.startsWith('select "id", "item_id", "remaining"'),
		rows: [['00000000-0000-4000-9000-0000000000b1', EGG, 6, '2026-01-05', '2025-12-28', NOW], ['00000000-0000-4000-9000-0000000000b2', SPINACH, 1, '2026-01-03', '2025-12-30', NOW]],
	},
	{
		when: (sql) => sql.startsWith('with "nearest"'),
		rows: [['00000000-0000-4000-9000-0000000000b1', EGG, '卵', '個', 6, '2026-01-02', 6], ['00000000-0000-4000-9000-0000000000b2', SPINACH, 'ほうれん草', '束', 1, '2026-01-03', 1]],
	},
	{
		when: (sql) => sql.startsWith('select "id", "name", "unit", COALESCE'),
		rows: [[TISSUE, 'ティッシュ', '箱', 0, 2, 0], [RICE, '米', 'kg', 0, 1, 1]],
	},
	{
		when: (sql) => sql.startsWith('select "id", "name", "unit", "category_id"'),
		rows: [[MILK, '牛乳', '本', CATEGORY, STORE, 1], [EGG, '卵', 'パック', CATEGORY, null, null], [TISSUE, 'ティッシュ', '箱', CATEGORY, null, 2]],
	},
	{ when: (sql) => sql.startsWith('select "id", "name", "sort_order" from "category"'), rows: [[CATEGORY, '食品', 0]] },
	{ when: (sql) => sql.startsWith('select "id", "name", "sort_order" from "store"'), rows: [[STORE, 'スーパー', 0]] },
	{
		when: (sql) => sql.startsWith('select "shopping_list_entry"."id"'),
		rows: [['00000000-0000-4000-9000-0000000000c1', MILK, '牛乳', '本', 2, 2, 1, STORE, 'open', null, null]],
	},
	{ when: (sql) => sql.includes('SUM("remaining")'), rows: [[MILK, 2, '2026-01-10'], [EGG, 5, '2026-01-05']] },
]

const rowsFor = (sql: string): readonly Row[] => rows.find((entry) => entry.when(sql))?.rows ?? []

const asObject = (row: Row) => Object.fromEntries(row.map((value, i) => [`c${i}`, value]))

type Statement = {
	sql: string
	bind: () => Statement
	raw: () => Promise<Row[]>
	run: () => Promise<unknown>
	all: () => Promise<unknown>
}

const result = (sql: string) => ({ results: rowsFor(sql).map(asObject), success: true, meta: {} })

const statement = (sql: string): Statement => {
	const self: Statement = {
		sql,
		bind: () => self,
		raw: async () => [...rowsFor(sql)],
		run: async () => result(sql),
		all: async () => result(sql),
	}
	return self
}

export const createStubD1 = (onPrepare?: (sql: string) => void) =>
	({
		prepare: (sql: string) => {
			onPrepare?.(sql)
			return statement(sql)
		},
		batch: async (statements: Statement[]) => statements.map((s) => result(s.sql)),
	}) as unknown as D1Database
