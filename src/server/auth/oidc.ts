import { Google } from 'arctic'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import type { Env } from '../env'

export type GoogleClaims = { sub: string; email: string | null; name: string | null }

export type GoogleOidc = {
	authorizationUrl(redirectUri: string, state: string, codeVerifier: string): URL
	exchange(redirectUri: string, code: string, codeVerifier: string): Promise<GoogleClaims>
}

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const GOOGLE_JWKS = new URL('https://www.googleapis.com/oauth2/v3/certs')

const claimsSchema = z.object({
	sub: z.string().min(1),
	email: z.string().nullish(),
	name: z.string().nullish(),
})

export async function verifyIdToken(
	idToken: string,
	options: { clientId: string; jwks: JWTVerifyGetKey; now?: Date },
): Promise<GoogleClaims> {
	const { payload } = await jwtVerify(idToken, options.jwks, {
		issuer: ISSUERS,
		audience: options.clientId,
		algorithms: ['RS256'],
		currentDate: options.now,
	})
	const claims = claimsSchema.parse(payload)
	return { sub: claims.sub, email: claims.email ?? null, name: claims.name ?? null }
}

let remoteJwks: JWTVerifyGetKey | undefined

export function googleOidc(env: Env): GoogleOidc {
	const jwks = (remoteJwks ??= createRemoteJWKSet(GOOGLE_JWKS))
	const client = (redirectUri: string) =>
		new Google(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, redirectUri)
	return {
		authorizationUrl: (redirectUri, state, codeVerifier) =>
			client(redirectUri).createAuthorizationURL(state, codeVerifier, ['openid', 'email', 'profile']),
		async exchange(redirectUri, code, codeVerifier) {
			const tokens = await client(redirectUri).validateAuthorizationCode(code, codeVerifier)
			return verifyIdToken(tokens.idToken(), { clientId: env.GOOGLE_CLIENT_ID, jwks })
		},
	}
}
