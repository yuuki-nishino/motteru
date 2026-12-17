import { env } from 'cloudflare:workers'
import { createApp } from './app'
import type { Env } from './env'
import { warm } from './warmup'

// アプリはグローバルスコープで組み立てる。ルーターの構築と、ルートの初回の実行（warm）が、リクエストの CPU 時間に数えられない。
const app = createApp(env as unknown as Env)

warm(env as unknown as Env, app).catch((error) => console.warn('warmup failed', error))

export default {
	fetch: (request, env, ctx) => app.fetch(request, env, ctx),
} satisfies ExportedHandler<Env>
