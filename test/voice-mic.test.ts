import { describe, expect, it } from 'vitest'
import {
	type MicState,
	type RecognizerHandlers,
	type SpeechRecognizer,
	appendSpoken,
	classifyRecognitionError,
	createMicController,
} from '../src/web/voice/mic'

// 認識を差し替える偽物。テストが、ブラウザが出す出来事を好きな順に出す。
function fakeRecognizer(options: { throwOnStart?: boolean; endSynchronously?: boolean } = {}) {
	let handlers: RecognizerHandlers | null = null
	const all: RecognizerHandlers[] = []
	const abortedBy: number[] = []
	const calls = { started: 0, stopped: 0, aborted: 0 }
	const recognizer: SpeechRecognizer = {
		start: (h) => {
			calls.started++
			if (options.throwOnStart) throw new Error('InvalidStateError')
			handlers = h
			const index = all.push(h) - 1
			abortedBy[index] = 0
			if (options.endSynchronously) h.onEnd()
			return {
				stop: () => {
					calls.stopped++
				},
				abort: () => {
					calls.aborted++
					abortedBy[index] = (abortedBy[index] ?? 0) + 1
				},
			}
		},
	}
	const live = () => {
		if (!handlers) throw new Error('not started')
		return handlers
	}
	return {
		recognizer,
		calls,
		abortedBy,
		emitAt: (index: number) => ({ end: () => all[index]!.onEnd() }),
		emit: {
			start: () => live().onStart(),
			result: (t: string) => live().onResult(t),
			error: (c: string) => live().onError(c),
			end: () => live().onEnd(),
		},
	}
}

function setup(options?: { throwOnStart?: boolean; endSynchronously?: boolean }) {
	const fake = fakeRecognizer(options)
	const states: MicState[] = []
	const spoken: string[] = []
	const mic = createMicController(
		fake.recognizer,
		(s) => states.push(s),
		(t) => spoken.push(t),
	)
	return { ...fake, mic, states, spoken }
}

describe('mic controller', () => {
	it('shows interim text while listening and hands over the final text only when recognition ends', () => {
		const t = setup()
		expect(t.mic.state()).toEqual({ kind: 'idle' })
		t.mic.toggle()
		expect(t.mic.state()).toEqual({ kind: 'starting' })
		t.emit.start()
		expect(t.mic.state()).toEqual({ kind: 'listening', interim: '' })
		t.emit.result('卵')
		t.emit.result('卵使い切っ')
		expect(t.mic.state()).toEqual({ kind: 'listening', interim: '卵使い切っ' })
		expect(t.spoken).toEqual([])

		t.emit.result('卵使い切った')
		t.emit.end()
		expect(t.spoken).toEqual(['卵使い切った'])
		expect(t.mic.state()).toEqual({ kind: 'idle' })
	})

	it('a second tap while listening stops the recognizer, and the text arrives once it ends', () => {
		const t = setup()
		t.mic.toggle()
		t.emit.start()
		t.emit.result('牛乳を買った')
		t.mic.toggle()
		expect(t.calls.stopped).toBe(1)
		expect(t.spoken).toEqual([])
		t.emit.end()
		expect(t.spoken).toEqual(['牛乳を買った'])
	})

	it('hands over nothing when nothing was heard', () => {
		const t = setup()
		t.mic.toggle()
		t.emit.start()
		t.emit.end()
		expect(t.spoken).toEqual([])
		expect(t.mic.state()).toEqual({ kind: 'idle' })
	})

	it.each([
		['not-allowed', 'denied'],
		['service-not-allowed', 'unavailable'],
		['no-speech', 'no-speech'],
		['network', 'other'],
		['audio-capture', 'other'],
	] as const)('the browser error %s becomes the %s state, keeps it after the end event, and hands over no text', (code, kind) => {
		const t = setup()
		t.mic.toggle()
		t.emit.start()
		t.emit.result('途中')
		t.emit.error(code)
		t.emit.end()
		expect(t.mic.state()).toEqual({ kind: 'error', error: kind })
		expect(t.spoken).toEqual([])
	})

	it('a denial before the recognizer ever starts listening is still shown', () => {
		const t = setup()
		t.mic.toggle()
		t.emit.error('not-allowed')
		t.emit.end()
		expect(t.mic.state()).toEqual({ kind: 'error', error: 'denied' })
	})

	it('a start that throws becomes the other error', () => {
		const t = setup({ throwOnStart: true })
		t.mic.toggle()
		expect(t.mic.state()).toEqual({ kind: 'error', error: 'other' })
	})

	it('tapping again after an error starts a new recognition', () => {
		const t = setup()
		t.mic.toggle()
		t.emit.error('no-speech')
		t.emit.end()
		t.mic.toggle()
		expect(t.calls.started).toBe(2)
		expect(t.mic.state()).toEqual({ kind: 'starting' })
		t.emit.start()
		t.emit.result('醤油を使い切った')
		t.emit.end()
		expect(t.spoken).toEqual(['醤油を使い切った'])
	})

	it('disposing aborts the recognizer and drops late events, so no text is handed over', () => {
		const t = setup()
		t.mic.toggle()
		t.emit.start()
		t.emit.result('卵')
		const before = t.states.length
		t.mic.dispose()
		expect(t.calls.aborted).toBe(1)
		t.emit.error('aborted')
		t.emit.end()
		expect(t.spoken).toEqual([])
		expect(t.states).toHaveLength(before)
	})

	it('releases the microphone by aborting the session once it ends', () => {
		const t = setup()
		t.mic.toggle()
		t.emit.start()
		t.emit.result('卵')
		t.emit.end()
		expect(t.calls.aborted).toBe(1)
	})

	it('aborts exactly once after an error followed by the end event', () => {
		const t = setup()
		t.mic.toggle()
		t.emit.start()
		t.emit.error('network')
		t.emit.end()
		expect(t.calls.aborted).toBe(1)
	})

	it('a late end from an older recognition does not abort the current one', () => {
		const t = setup()
		t.mic.toggle()
		t.emit.start()
		t.emit.end()
		t.mic.toggle()
		t.emit.start()
		t.emitAt(0).end()
		expect(t.abortedBy).toEqual([1, 0])
	})

	it('aborts a session whose end arrived before start returned', () => {
		const t = setup({ endSynchronously: true })
		t.mic.toggle()
		expect(t.calls.aborted).toBe(1)
		expect(t.mic.state()).toEqual({ kind: 'idle' })
	})

	it('an aborted error is not shown as an error', () => {
		expect(classifyRecognitionError('aborted')).toBe('aborted')
	})
})

describe('appendSpoken', () => {
	it('puts the first words into an empty field as they are', () => {
		expect(appendSpoken('', '卵使い切った', 500)).toEqual({ text: '卵使い切った', truncated: false })
	})

	it('puts 。 between a sentence that has no ending and the next utterance', () => {
		expect(appendSpoken('牛乳を買った', '卵使い切った', 500).text).toBe('牛乳を買った。卵使い切った')
	})

	it.each(['牛乳を買った。', '牛乳を買った、', '牛乳を買った！', '牛乳を買った ', '牛乳を買った\n'])('adds no separator after %j', (current) => {
		expect(appendSpoken(current, '卵使い切った', 500).text).toBe(`${current}卵使い切った`)
	})

	it('ignores blank speech and trims spaces around the heard text', () => {
		expect(appendSpoken('牛乳', '  ', 500)).toEqual({ text: '牛乳', truncated: false })
		expect(appendSpoken('', ' 卵 ', 500).text).toBe('卵')
	})

	it('cuts at the limit and says so', () => {
		const current = 'あ'.repeat(496)
		const result = appendSpoken(current, '卵を買った', 500)
		expect(result.truncated).toBe(true)
		expect(result.text).toHaveLength(500)
		expect(result.text.startsWith(current)).toBe(true)
	})

	it('fits exactly at the limit without cutting', () => {
		const result = appendSpoken('あ'.repeat(496), 'いうえ', 500)
		expect(result).toEqual({ text: `${'あ'.repeat(496)}。いうえ`.slice(0, 500), truncated: false })
	})

	it('does not leave half of a surrogate pair when cutting', () => {
		const result = appendSpoken('あ'.repeat(497), '😀x', 500)
		expect(result.truncated).toBe(true)
		expect(result.text.length).toBeLessThanOrEqual(500)
		const last = result.text.charCodeAt(result.text.length - 1)
		expect(last >= 0xd800 && last <= 0xdbff).toBe(false)
	})
})
