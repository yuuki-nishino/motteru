import { defineConfig } from '@playwright/test'

const baseURL = process.env.BASE_URL ?? 'http://localhost:5173'
const local = !process.env.BASE_URL

export default defineConfig({
	testDir: './e2e',
	fullyParallel: true,
	reporter: [['list']],
	use: {
		baseURL,
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
		trace: 'retain-on-failure',
	},
	webServer: local
		? {
				command: 'npm run db:migrate:local && npx vite --port 5173 --strictPort',
				url: baseURL,
				reuseExistingServer: true,
				timeout: 60_000,
			}
		: undefined,
})
