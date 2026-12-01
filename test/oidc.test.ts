import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { describe, expect, it } from 'vitest'
import { verifyIdToken } from '../src/server/auth/oidc'

const CLIENT_ID = 'client-123'
const now = () => Math.floor(Date.now() / 1000)

async function signer() {
	const { publicKey, privateKey } = await generateKeyPair('RS256')
	const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
	const jwks = createLocalJWKSet({ keys: [jwk] })
	const sign = (claims: Record<string, unknown>, key = privateKey) =>
		new SignJWT(claims)
			.setProtectedHeader({ alg: 'RS256', kid: 'k1' })
			.sign(key)
	return { jwks, sign }
}

const valid = () => ({
	iss: 'https://accounts.google.com',
	aud: CLIENT_ID,
	sub: 'google-sub',
	email: 'alice@example.com',
	name: 'Alice',
	iat: now(),
	exp: now() + 3600,
})

describe('verifyIdToken', () => {
	it('accepts a well-formed token and returns the claims', async () => {
		const { jwks, sign } = await signer()
		const claims = await verifyIdToken(await sign(valid()), { clientId: CLIENT_ID, jwks })
		expect(claims).toEqual({ sub: 'google-sub', email: 'alice@example.com', name: 'Alice' })
	})

	it('accepts the issuer without scheme', async () => {
		const { jwks, sign } = await signer()
		const token = await sign({ ...valid(), iss: 'accounts.google.com' })
		await expect(verifyIdToken(token, { clientId: CLIENT_ID, jwks })).resolves.toMatchObject({
			sub: 'google-sub',
		})
	})

	it('rejects a token signed by a different key', async () => {
		const { jwks } = await signer()
		const other = await generateKeyPair('RS256')
		const forged = await new SignJWT(valid())
			.setProtectedHeader({ alg: 'RS256', kid: 'k1' })
			.sign(other.privateKey)
		await expect(verifyIdToken(forged, { clientId: CLIENT_ID, jwks })).rejects.toThrow()
	})

	it('rejects a token for another audience', async () => {
		const { jwks, sign } = await signer()
		const token = await sign({ ...valid(), aud: 'someone-else' })
		await expect(verifyIdToken(token, { clientId: CLIENT_ID, jwks })).rejects.toThrow()
	})

	it('rejects a token from another issuer', async () => {
		const { jwks, sign } = await signer()
		const token = await sign({ ...valid(), iss: 'https://evil.example.com' })
		await expect(verifyIdToken(token, { clientId: CLIENT_ID, jwks })).rejects.toThrow()
	})

	it('rejects an expired token', async () => {
		const { jwks, sign } = await signer()
		const token = await sign({ ...valid(), iat: now() - 7200, exp: now() - 3600 })
		await expect(verifyIdToken(token, { clientId: CLIENT_ID, jwks })).rejects.toThrow()
	})

	it('rejects an unsigned token', async () => {
		const { jwks } = await signer()
		const body = btoa(JSON.stringify(valid())).replaceAll('=', '')
		const header = btoa(JSON.stringify({ alg: 'none' })).replaceAll('=', '')
		await expect(verifyIdToken(`${header}.${body}.`, { clientId: CLIENT_ID, jwks })).rejects.toThrow()
	})
})
