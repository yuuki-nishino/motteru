import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
	define: { __LAB_VOICE__: JSON.stringify(process.env.CLOUDFLARE_ENV === 'staging') },
	plugins: [react(), cloudflare()],
})
