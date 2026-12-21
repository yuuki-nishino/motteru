import type { AiClient, Transcriber } from './ai/model'
import type { GoogleOidc } from './auth/oidc'
import type { Db } from './db/client'
import type { Env } from './env'

export type Deps = {
	oidc: (env: Env) => GoogleOidc
	ai: (env: Env) => AiClient
	transcribe: (env: Env) => Transcriber
	now: () => Date
}

export type AppEnv = {
	Bindings: Env
	Variables: { db: Db; deps: Deps }
}
