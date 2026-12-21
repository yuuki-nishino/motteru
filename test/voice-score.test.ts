import { describe, expect, it } from 'vitest'
import { charErrors, latestPerSentence, normalize, summarize, totalCer, type VoiceRow } from '../eval/voice/score'

describe('normalize', () => {
	it('treats kanji numerals and digits the same', () => {
		expect(normalize('卵を三個買った')).toBe(normalize('卵を3個買った'))
		expect(normalize('十二本')).toBe('12本')
		expect(normalize('二十本')).toBe('20本')
		expect(normalize('三百グラム')).toBe('300グラム')
		expect(normalize('百五十')).toBe('150')
		expect(normalize('十')).toBe('10')
		expect(normalize('二〇二六')).toBe('2026')
	})

	it('folds width, case and strips punctuation and spaces but keeps decimals', () => {
		expect(normalize('ＡＢＣ　１２３')).toBe('abc123')
		expect(normalize('ﾖｰｸﾞﾙﾄ、買った。')).toBe('ヨーグルト買った')
		expect(normalize('牛乳 を\n買った！')).toBe('牛乳を買った')
		expect(normalize('1.5リットル')).toBe('1.5リットル')
		expect(normalize('1,000円')).toBe('1000円')
		expect(normalize('買った.')).toBe('買った')
	})

	it('does not unify hiragana with kanji', () => {
		expect(normalize('しょうゆ')).not.toBe(normalize('醤油'))
	})
})

describe('CER', () => {
	it('is zero for equal text after normalization', () => {
		expect(charErrors('牛乳を2本買ってきた。', '牛乳を二本買ってきた')).toEqual({ errors: 0, length: 10 })
	})

	it('counts substitutions, insertions and deletions per character', () => {
		expect(charErrors('卵を使い切った', '玉子を使い切った').errors).toBe(2)
		expect(charErrors('abcd', 'abd').errors).toBe(1)
		expect(charErrors('abc', 'abcde').errors).toBe(2)
		expect(charErrors('こんにちは', '').errors).toBe(5)
	})

	it('pools errors over total reference characters', () => {
		expect(totalCer([{ errors: 1, length: 10 }, { errors: 1, length: 30 }])).toBeCloseTo(0.05)
		expect(totalCer([])).toBeNull()
	})
})

const row = (o: Partial<VoiceRow>): VoiceRow => ({
	sentence_id: 's01',
	method: 'browser',
	mode: 'concurrent',
	attempt: 1,
	transcript: '牛乳を買った',
	latency_ms: 500,
	audio_seconds: 3,
	error: null,
	user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
	created_at: '2026-12-18T01:00:00.000Z',
	...o,
})

describe('summarize', () => {
	const reference = new Map([['s01', '牛乳を買った'], ['s02', '卵を使い切った']])

	it('keeps only the latest attempt per device, sentence and method', () => {
		const rows = [row({ transcript: '旧', created_at: '2026-12-18T01:00:00.000Z' }), row({ transcript: '牛乳を買った', created_at: '2026-12-18T01:05:00.000Z' })]
		expect(latestPerSentence(rows)).toHaveLength(1)
		expect(summarize(rows, reference)[0]?.cer).toBe(0)
	})

	it('does not count a conflict tag on a good transcript as a failure', () => {
		const rows = [row({ method: 'ai', error: 'conflict:browser:audio-capture' })]
		expect(summarize(rows, reference)[0]?.failures).toBe(0)
	})

	it('computes per method CER, p95, failures and device label', () => {
		const rows = [
			row({ sentence_id: 's01', method: 'browser', transcript: '牛乳を買った', latency_ms: 300 }),
			row({ sentence_id: 's02', method: 'browser', transcript: '', latency_ms: 900, error: 'no-speech' }),
			row({ sentence_id: 's01', method: 'ai', transcript: '牛乳を買った。', latency_ms: 1200, audio_seconds: 4 }),
			row({ sentence_id: 's02', method: 'ai', transcript: '卵を使い切った', latency_ms: 1800, audio_seconds: 5 }),
		]
		const out = summarize(rows, reference)
		const browser = out.find((s) => s.method === 'browser')
		const ai = out.find((s) => s.method === 'ai')
		expect(browser).toMatchObject({ device: 'iPhone の Safari', sentences: 2, failures: 1, p95Ms: 900, mode: 'concurrent' })
		expect(browser?.cer).toBeCloseTo(7 / 13)
		expect(ai).toMatchObject({ sentences: 2, failures: 0, cer: 0, p95Ms: 1800, audioSeconds: 9 })
	})
})
