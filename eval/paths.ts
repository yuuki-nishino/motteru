import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const evalDir = path.dirname(fileURLToPath(import.meta.url))
export const dataDir = path.join(evalDir, 'data')
export const recordingsDir = path.join(evalDir, 'recordings')
export const reportsDir = path.join(evalDir, 'reports')
