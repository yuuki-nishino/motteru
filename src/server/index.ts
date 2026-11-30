import { createApp } from './app'
import type { Env } from './env'

let app: ReturnType<typeof createApp> | undefined

export default {
	fetch: (request, env, ctx) => (app ??= createApp(env)).fetch(request, env, ctx),
} satisfies ExportedHandler<Env>
