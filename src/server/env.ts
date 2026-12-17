export type Env = {
	DB: D1Database
	GOOGLE_CLIENT_ID: string
	GOOGLE_CLIENT_SECRET: string
	OPENAI_API_KEY?: string
	E2E_LOGIN_SECRET?: string
	EXPOSE_D1_ROWS?: string
}
