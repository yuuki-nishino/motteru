const toHex = (bytes: ArrayBuffer) =>
	[...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')

export const hashToken = async (token: string) =>
	toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))

export const newToken = () =>
	btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '')
