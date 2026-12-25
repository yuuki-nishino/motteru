import { Buffer } from 'node:buffer'

// JS で1文字ずつ組み立てると、1 MB あたり約25ms の CPU を使った（ステージングで測った）。ネイティブの Buffer に任せる。
export const bytesToBase64 = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
