const CHUNK = 0x8000

// 1回に渡す長さを区切って、巨大な文字列を1文字ずつ足さずに base64 にする。
export function bytesToBase64(bytes: Uint8Array): string {
	const parts: string[] = []
	for (let i = 0; i < bytes.length; i += CHUNK) parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)))
	return btoa(parts.join(''))
}
