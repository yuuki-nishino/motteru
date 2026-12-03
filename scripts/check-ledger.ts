import { execFileSync } from 'node:child_process'

const USAGE = `usage: npm run check-ledger -- (--local | --remote) [--env <name>] [--db <database>]
  --local       the local D1 under .wrangler/state
  --remote      the deployed D1 (needs wrangler login)
  --env <name>  a wrangler.jsonc environment, such as staging
  --db <name>   defaults to motteru, or motteru-<env> when --env is given`

type Args = { target: '--local' | '--remote'; env: string | null; db: string }

function parseArgs(argv: string[]): Args {
	let target: Args['target'] | null = null
	let env: string | null = null
	let db: string | null = null
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		if (arg === '--local' || arg === '--remote') target = arg
		else if (arg === '--env') env = argv[++i] ?? null
		else if (arg === '--db') db = argv[++i] ?? null
		else throw new Error(`unknown argument ${arg}\n${USAGE}`)
	}
	if (!target) throw new Error(`pass --local or --remote\n${USAGE}`)
	return { target, env, db: db ?? (env ? `motteru-${env}` : 'motteru') }
}

const MISMATCHES = `
SELECT item.household_id AS household_id, item.id AS item_id, item.name AS name,
	COALESCE(lots.remaining, 0) AS remaining, COALESCE(ledger.delta, 0) AS ledger
FROM item
LEFT JOIN (SELECT household_id, item_id, SUM(remaining) AS remaining FROM lot GROUP BY household_id, item_id) lots
	ON lots.household_id = item.household_id AND lots.item_id = item.id
LEFT JOIN (SELECT household_id, item_id, SUM(delta) AS delta FROM stock_event_line GROUP BY household_id, item_id) ledger
	ON ledger.household_id = item.household_id AND ledger.item_id = item.id
WHERE COALESCE(lots.remaining, 0) <> COALESCE(ledger.delta, 0)
ORDER BY item.household_id, item.id`

type Row = { household_id: string; item_id: string; name: string; remaining: number; ledger: number }

function query(args: Args, sql: string): Row[] {
	const flags = ['wrangler', 'd1', 'execute', args.db, '--config', 'wrangler.jsonc', args.target, '--json', '--command', sql.replace(/\s+/g, ' ').trim()]
	if (args.env) flags.push('--env', args.env)
	const stdout = execFileSync('npx', flags, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
	const parsed = JSON.parse(stdout.slice(stdout.indexOf('['))) as { results: Row[]; success: boolean }[]
	const first = parsed[0]
	if (!first?.success) throw new Error(`wrangler d1 execute failed: ${stdout}`)
	return first.results
}

let args: Args
try {
	args = parseArgs(process.argv.slice(2))
} catch (error) {
	console.error(error instanceof Error ? error.message : error)
	process.exit(2)
}
const rows = query(args, MISMATCHES)
const where = `${args.db} (${args.target.slice(2)}${args.env ? `, env ${args.env}` : ''})`
if (rows.length === 0) {
	console.log(`ledger ok: every item's sum(delta) equals sum(remaining) in ${where}`)
} else {
	console.error(`ledger mismatch in ${where}: ${rows.length} item(s)`)
	for (const row of rows) {
		console.error(
			`  household=${row.household_id} item=${row.item_id} name=${row.name} remaining=${row.remaining} ledger=${row.ledger} diff=${row.remaining - row.ledger}`,
		)
	}
	process.exitCode = 1
}
