export type D1Meter = { d1: D1Database; rowsRead: () => number }

export function meterD1(real: D1Database): D1Meter {
	let rowsRead = 0
	const unwrapped = new WeakMap<object, D1PreparedStatement>()

	const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
		const proxy: D1PreparedStatement = new Proxy(stmt, {
			get(target, prop) {
				if (prop === 'bind') return (...values: unknown[]) => wrap(target.bind(...values))
				if (prop === 'run' || prop === 'all') {
					return async () => {
						const result = await target[prop]()
						rowsRead += result.meta.rows_read ?? 0
						return result
					}
				}
				if (prop === 'raw') {
					return async () => {
						const result = await target.all()
						rowsRead += result.meta.rows_read ?? 0
						return result.results.map((row) => Object.values(row as object))
					}
				}
				const value = Reflect.get(target, prop)
				return typeof value === 'function' ? value.bind(target) : value
			},
		})
		unwrapped.set(proxy, stmt)
		return proxy
	}

	const d1 = new Proxy(real, {
		get(target, prop) {
			if (prop === 'prepare') return (query: string) => wrap(target.prepare(query))
			if (prop === 'batch') {
				return async (statements: D1PreparedStatement[]) => {
					const results = await target.batch(statements.map((s) => unwrapped.get(s) ?? s))
					for (const result of results) rowsRead += result.meta.rows_read ?? 0
					return results
				}
			}
			const value = Reflect.get(target, prop)
			return typeof value === 'function' ? value.bind(target) : value
		},
	})

	return { d1, rowsRead: () => rowsRead }
}
