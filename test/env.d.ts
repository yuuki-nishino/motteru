declare namespace Cloudflare {
	interface Env {
		DB: D1Database
		TEST_MIGRATIONS: import('@cloudflare/vitest-plugin/types').D1Migration[]
	}
}

declare module '*?raw' {
	const content: string
	export default content
}
