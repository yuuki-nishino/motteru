import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { dataDir } from './paths'
import { itemMasterSchema } from './schemas'

const USAGE = `使い方: tsx eval/export-items.ts --db <D1 のデータベース名> [--env <wrangler の環境名>] [--household <世帯 ID>] [--out <出力先>]

D1 に入っている品目を eval/data/items.json に書き出す（リモートの D1 を読むだけで、書き換えない）。
世帯が複数あるときは --household が要る。`

const { values } = parseArgs({
	options: {
		db: { type: 'string' },
		env: { type: 'string' },
		household: { type: 'string' },
		out: { type: 'string', default: path.join(dataDir, 'items.json') },
		help: { type: 'boolean', default: false },
	},
})

if (values.help || !values.db) {
	console.log(USAGE)
	process.exit(values.help ? 0 : 1)
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`

const where = ['item.archived_at IS NULL', ...(values.household ? [`item.household_id = ${quote(values.household)}`] : [])].join(' AND ')
const sql = `SELECT item.id AS id, item.name AS name, category.name AS categoryName, item.household_id AS householdId FROM item JOIN category ON category.household_id = item.household_id AND category.id = item.category_id WHERE ${where} ORDER BY category.sort_order, item.name`

const args = ['wrangler', 'd1', 'execute', values.db, '--remote', '--json', '--command', sql, ...(values.env ? ['--env', values.env] : [])]
const stdout = execFileSync('npx', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })

const rowSchema = z.object({ id: z.string(), name: z.string(), categoryName: z.string(), householdId: z.string() })
const resultSchema = z.array(z.object({ results: z.array(rowSchema) })).min(1)
const rows = resultSchema.parse(JSON.parse(stdout))[0]?.results ?? []

const households = new Set(rows.map((row) => row.householdId))
if (households.size > 1) {
	console.error(`世帯が ${households.size} つある。--household で選ぶ: ${[...households].join(', ')}`)
	process.exit(1)
}

if (rows.length === 0) {
	console.error('品目が 0 件だった。アプリで品目を登録してから書き出す')
	process.exit(1)
}

const master = itemMasterSchema.parse(rows.map(({ id, name, categoryName }) => ({ id, name, categoryName })))
await mkdir(path.dirname(values.out), { recursive: true })
await writeFile(values.out, `${JSON.stringify(master, null, '\t')}\n`)
console.log(`${master.length} 件を ${path.relative(process.cwd(), values.out)} に書いた`)
