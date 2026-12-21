import { percentile95 } from '../score'

// このファイルは純粋に保つ。node の import を足さない（tsconfig.worker.json でも型検査される）。

// 音声の評価（PR9）の採点。ブラウザの認識結果と AI の文字起こしを、同じ規則で正規化して CER を出す。

export const USES_PER_DAY = 5
export const SECONDS_PER_USE = 10
export const DAYS_PER_MONTH = 30

const DIGITS: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
const NUMERAL = /[〇零一二三四五六七八九十百千]+/gu

// 漢数字の並びを算用数字にする。「十二」「二十」「三百」のような位取りと、「二〇二六」のような並べ書きを読む。
function kanjiToNumber(run: string): string {
	let total = 0
	let digit: number | null = null
	let positional = true
	for (const ch of run) if (UNITS[ch] !== undefined) positional = false
	if (positional) return [...run].map((ch) => String(DIGITS[ch])).join('')
	for (const ch of run) {
		const unit = UNITS[ch]
		if (unit !== undefined) {
			total += (digit ?? 1) * unit
			digit = null
		} else digit = DIGITS[ch] ?? 0
	}
	return String(total + (digit ?? 0))
}

/**
 * 正規化の規則。ブラウザの結果も AI の結果も、正解の文も、同じ関数を通す。
 * 1. NFKC（全角の英数字と記号を半角にし、半角カナを全角にする）、英字は小文字にする。
 * 2. 漢数字の並び（〇零一二三…九十百千）を算用数字にする。「三個」と「3個」は同じ。「十分」の「十」のような
 *    数でない漢数字も変えるが、全員に同じ変換なので差にならない。
 * 3. 数字のあいだの `,` と `.` は小数と桁区切りなので残す。そのほかの句読点・記号・空白・改行は消す。
 * 4. ひらがなとカタカナの違い、漢字とかなの違いは直さない。「しょうゆ」と「醤油」は誤りに数える。
 */
export function normalize(text: string): string {
	const folded = text.normalize('NFKC').toLowerCase().replace(NUMERAL, kanjiToNumber)
	return folded
		.replace(/(?<=\d)[,，](?=\d{3})/gu, '')
		.replace(/(?<!\d)\.|\.(?!\d)/gu, '')
		.replace(/[\p{P}\p{S}\p{Z}\p{C}]/gu, (ch) => (ch === '.' ? ch : ''))
}

export function editDistance(a: readonly string[], b: readonly string[]): number {
	let previous = Array.from({ length: b.length + 1 }, (_, j) => j)
	for (let i = 1; i <= a.length; i++) {
		const current = [i]
		for (let j = 1; j <= b.length; j++) {
			const substitution = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)
			current[j] = Math.min(substitution, (previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1)
		}
		previous = current
	}
	return previous[b.length] ?? 0
}

export type Cer = { errors: number; length: number }

export function charErrors(reference: string, hypothesis: string): Cer {
	const ref = Array.from(normalize(reference))
	const hyp = Array.from(normalize(hypothesis))
	return { errors: editDistance(ref, hyp), length: ref.length }
}

// 文ごとの CER の平均ではなく、誤りの合計 ÷ 正解の文字数の合計。長い文に重みがかかる。
export const totalCer = (scores: readonly Cer[]): number | null => {
	const length = scores.reduce((sum, s) => sum + s.length, 0)
	return length === 0 ? null : scores.reduce((sum, s) => sum + s.errors, 0) / length
}

export type VoiceRow = {
	sentence_id: string
	method: 'browser' | 'ai'
	mode: 'concurrent' | 'sequential'
	attempt: number
	transcript: string
	latency_ms: number
	audio_seconds: number | null
	error: string | null
	user_agent: string
	created_at: string
}

// 同じ端末・文・やり方で読み直したときは、いちばん新しい1行だけを採点する。
export function latestPerSentence(rows: readonly VoiceRow[]): VoiceRow[] {
	const latest = new Map<string, VoiceRow>()
	for (const row of rows) {
		const key = `${row.user_agent}\u0000${row.sentence_id}\u0000${row.method}`
		const seen = latest.get(key)
		if (!seen || row.created_at > seen.created_at) latest.set(key, row)
	}
	return [...latest.values()]
}

export const deviceLabel = (userAgent: string): string => {
	if (/iPhone|iPad/u.test(userAgent)) return /CriOS|FxiOS|EdgiOS/u.test(userAgent) ? 'iPhone（Safari 以外）' : 'iPhone の Safari'
	if (/Android/u.test(userAgent)) return 'Android'
	return userAgent.slice(0, 40) || '不明'
}

export type MethodSummary = {
	device: string
	method: 'browser' | 'ai'
	mode: 'concurrent' | 'sequential' | 'mixed'
	sentences: number
	failures: number
	cer: number | null
	p95Ms: number | null
	audioSeconds: number
}

export function summarize(rows: readonly VoiceRow[], reference: ReadonlyMap<string, string>): MethodSummary[] {
	const groups = new Map<string, VoiceRow[]>()
	for (const row of latestPerSentence(rows)) {
		const key = `${deviceLabel(row.user_agent)}\u0000${row.method}`
		groups.set(key, [...(groups.get(key) ?? []), row])
	}
	return [...groups.entries()].map(([key, group]) => {
		const [device = '', method = 'browser'] = key.split('\u0000')
		const known = group.filter((row) => reference.has(row.sentence_id))
		const modes = new Set(known.map((row) => row.mode))
		return {
			device,
			method: method as 'browser' | 'ai',
			mode: modes.size === 1 ? ([...modes][0] ?? 'mixed') : 'mixed',
			sentences: known.length,
			failures: known.filter((row) => (row.error !== null && !row.error.startsWith('conflict:')) || row.transcript.trim() === '').length,
			cer: totalCer(known.map((row) => charErrors(reference.get(row.sentence_id) ?? '', row.transcript))),
			p95Ms: percentile95(known.map((row) => row.latency_ms)),
			audioSeconds: known.reduce((sum, row) => sum + (row.audio_seconds ?? 0), 0),
		}
	})
}

// 1分あたりの費用。AI は単価（USD/分）。ブラウザの認識は呼び出しの費用がかからない。
export const costPerMinuteUsd = (method: 'browser' | 'ai', usdPerMinuteAi: number): number => (method === 'ai' ? usdPerMinuteAi : 0)

export const monthlyMinutes = (): number => (USES_PER_DAY * SECONDS_PER_USE * DAYS_PER_MONTH) / 60
