import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { z } from 'zod'
import { dataDir } from './paths'
import {
	type ExpiryCase,
	expiryCaseSchema,
	itemMasterSchema,
	type MasterItem,
	type ReceiptCaseFile,
	receiptCaseFileSchema,
	type TextCase,
	textCaseSchema,
} from './schemas'

export type ReceiptCase = ReceiptCaseFile & { name: string; imagePath: string }

export type Dataset = {
	master: MasterItem[]
	masterFile: string
	text: TextCase[]
	receipts: ReceiptCase[]
	expiry: ExpiryCase[]
	usingExample: boolean
}

const isExample = (file: string) => path.basename(file).startsWith('example')

const exists = async (file: string): Promise<boolean> =>
	readFile(file).then(
		() => true,
		() => false,
	)

async function readJson<T>(file: string, schema: z.ZodType<T>): Promise<T> {
	const raw = await readFile(file, 'utf8')
	try {
		return schema.parse(JSON.parse(raw))
	} catch (error) {
		throw new Error(`${path.relative(dataDir, file)} を読めない: ${error instanceof Error ? error.message : String(error)}`)
	}
}

async function readJsonl<T>(file: string, schema: z.ZodType<T>): Promise<T[]> {
	const lines = (await readFile(file, 'utf8')).split('\n')
	return lines.flatMap((line, index) => {
		if (line.trim() === '') return []
		try {
			return [schema.parse(JSON.parse(line))]
		} catch (error) {
			throw new Error(`${path.relative(dataDir, file)}:${index + 1} を読めない: ${error instanceof Error ? error.message : String(error)}`)
		}
	})
}

// 自分のデータがあれば、example は使わない。useExample で example だけに固定する。
async function listFiles(dir: string, extension: string, useExample: boolean): Promise<string[]> {
	const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith(extension)).sort()
	const own = names.filter((name) => !isExample(name))
	const chosen = useExample || own.length === 0 ? names.filter(isExample) : own
	return chosen.map((name) => path.join(dir, name))
}

export async function loadDataset(options: { useExample: boolean }): Promise<Dataset> {
	const ownMaster = path.join(dataDir, 'items.json')
	const masterFile = !options.useExample && (await exists(ownMaster)) ? ownMaster : path.join(dataDir, 'items.example.json')
	const master = await readJson(masterFile, itemMasterSchema)

	const text = (await Promise.all((await listFiles(path.join(dataDir, 'text'), '.jsonl', options.useExample)).map((f) => readJsonl(f, textCaseSchema)))).flat()

	const receiptDir = path.join(dataDir, 'receipts')
	const receipts = await Promise.all(
		(await listFiles(receiptDir, '.json', options.useExample)).map(async (file) => {
			const parsed = await readJson(file, receiptCaseFileSchema)
			return { ...parsed, name: path.basename(file, '.json'), imagePath: path.join(receiptDir, parsed.image) }
		}),
	)

	const ownExpiry = path.join(dataDir, 'expiry.jsonl')
	const expiryFile = !options.useExample && (await exists(ownExpiry)) ? ownExpiry : path.join(dataDir, 'expiry.example.jsonl')
	const expiry = await readJsonl(expiryFile, expiryCaseSchema)

	const known = new Set(master.map((item) => item.id))
	const unknown = [
		...text.flatMap((c) => c.expected.operations.map((op) => [c.id, op.item] as const)),
		...receipts.flatMap((c) => c.expected.map((line) => [`receipt ${c.name}`, line.item] as const)),
	].filter(([, ref]) => ref.kind === 'existing' && !known.has(ref.itemId))
	if (unknown.length > 0) {
		const cases = [...new Set(unknown.map(([id]) => id))].join(', ')
		throw new Error(
			`期待値が ${path.relative(dataDir, masterFile)} にない品目 ID を指している: ${cases}。品目マスタと文例を合わせるか、example だけで流すなら --example を付ける`,
		)
	}

	return { master, masterFile: path.relative(dataDir, masterFile), text, receipts, expiry, usingExample: isExample(masterFile) }
}

const MIME_BY_EXTENSION: Record<string, string> = {
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png',
	'.heic': 'image/heic',
}

export type ReceiptImage = { base64: string; mime: string }

// 画像はメモリに載せて API に送るだけで、どこにも書かない。
export async function readReceiptImage(imagePath: string): Promise<ReceiptImage | null> {
	const mime = MIME_BY_EXTENSION[path.extname(imagePath).toLowerCase()]
	if (!mime) return null
	const bytes = await readFile(imagePath).catch(() => null)
	return bytes ? { base64: bytes.toString('base64'), mime } : null
}
