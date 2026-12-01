import { createApp } from './app'
import type { Env } from './env'
import { warm } from './warmup'

warm().catch((error) => console.warn('warmup failed', error))

let app: ReturnType<typeof createApp> | undefined

export default {
	fetch: (request, env, ctx) => (app ??= createApp(env)).fetch(request, env, ctx),
} satisfies ExportedHandler<Env>
