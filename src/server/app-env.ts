import type { AiClient } from './ai/model'
import type { GoogleOidc } from './auth/oidc'
import type { Db } from './db/client'
import type { Env } from './env'

export type Deps = {
	oidc: (env: Env) => GoogleOidc
	ai: (env: Env) => AiClient
	now: () => Date
}

export type AppEnv = {
	Bindings: Env
	Variables: { db: Db; deps: Deps }
}
