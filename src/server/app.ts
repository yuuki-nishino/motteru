import { Hono } from 'hono'
import type { AppEnv, Deps } from './app-env'
import { openaiClient } from './ai/openai'
import { openaiTranscriber } from './ai/transcribe'
import { googleOidc } from './auth/oidc'
import { createDb } from './db/client'
import { meterD1 } from './db/meter'
import type { Env } from './env'
import { buildRoutes } from './routes'
import { type RouteDef, guard } from './routes/route'

export const defaultDeps: Deps = { oidc: googleOidc, ai: (env) => openaiClient(env.OPENAI_API_KEY),
	transcribe: (env) => openaiTranscriber(env.OPENAI_API_KEY),
	now: () => new Date() }

export function createApp(env: Env, deps: Deps = defaultDeps, table: readonly RouteDef[] = buildRoutes(env)) {
	const app = new Hono<AppEnv>()
	app.use('/api/*', async (c, next) => {
		const meter = c.env.EXPOSE_D1_ROWS === '1' ? meterD1(c.env.DB) : null
		c.set('db', createDb(meter?.d1 ?? c.env.DB))
		c.set('deps', deps)
		await next()
		c.header('cache-control', 'no-store')
		if (meter) c.header('x-d1-rows-read', String(meter.rowsRead()))
	})
	for (const route of table) app.on(route.method, route.path, guard(route))
	app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))
	return app
}
