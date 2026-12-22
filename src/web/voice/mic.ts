// 入力欄のマイク。DOM に触れない純粋な部分（状態、エラーの分類、文字の足し方）と、認識を差し替える口。
// ブラウザの実装は browserRecognizer.ts。テストは偽の SpeechRecognizer を渡す。

export type MicErrorKind = 'denied' | 'unavailable' | 'no-speech' | 'other'

export type MicState =
	| { kind: 'idle' }
	| { kind: 'starting' }
	| { kind: 'listening'; interim: string }
	| { kind: 'error'; error: MicErrorKind }

// 認識の1回分から届く出来事。text は、その回の聞き取り全体（途中でも最後でも、これまでの全部）。
export type RecognizerHandlers = {
	onStart: () => void
	onResult: (text: string) => void
	onError: (code: string) => void
	onEnd: () => void
}

export type RecognizerSession = { stop: () => void; abort: () => void }

// start は、始められなければ投げる。1回ごとに新しい認識を作る（iOS の Safari で動いた形）。
export type SpeechRecognizer = { start: (handlers: RecognizerHandlers) => RecognizerSession }

export function classifyRecognitionError(code: string): MicErrorKind | 'aborted' {
	switch (code) {
		case 'not-allowed':
			return 'denied'
		// iOS で「音声入力」がオフのとき。
		case 'service-not-allowed':
			return 'unavailable'
		case 'no-speech':
			return 'no-speech'
		// こちらが止めたとき。エラーとして見せない。
		case 'aborted':
			return 'aborted'
		default:
			return 'other'
	}
}

export const MIC_ERROR_MESSAGE: Record<MicErrorKind, string> = {
	denied:
		'マイクか音声認識が許可されていません。iPhone の場合は、設定 → Safari → マイク で許可するか、アドレスバーの「ぁあ」→「Web サイトの設定」で許可してから、もう一度押してください。',
	unavailable: '音声入力を使えませんでした。iPhone の設定 → 一般 → キーボード で『音声入力』をオンにしてください。',
	'no-speech': '声が聞こえませんでした。もう一度押して、話してください。',
	other: '聞き取れませんでした。ほかのアプリがマイクを使っていないか確かめて、もう一度押してください。',
}

const ENDS_SENTENCE = /[。、！？!?\s]$/

// 聞き取った文字を、いまの文章の最後に足す。
// 発話は1文ずつ別々に聞き取られ、iOS の認識は句読点を入れない。区切らずにつなぐと
// 「卵を買った牛乳を使い切った」になり、AI が操作を分けにくい。そこで、文章がすでに句読点か
// 空白・改行で終わっていなければ「。」をはさむ（日本語の文は空白で区切らない）。空の入力欄には、そのまま入れる。
export function appendSpoken(current: string, spoken: string, max: number): { text: string; truncated: boolean } {
	const heard = spoken.trim()
	if (heard === '') return { text: current, truncated: false }
	const joined = current === '' ? heard : `${current}${ENDS_SENTENCE.test(current) ? '' : '。'}${heard}`
	if (joined.length <= max) return { text: joined, truncated: false }
	// 文字数は UTF-16 の単位（textarea の maxLength と、サーバーの max と同じ数え方）。対の途中で切らない。
	let cut = joined.slice(0, max)
	const last = cut.charCodeAt(cut.length - 1)
	if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
	return { text: cut, truncated: true }
}

export type MicController = {
	state: () => MicState
	// 押すと、止まっていれば始め、聞いていれば止める。
	toggle: () => void
	// シートを閉じるとき。文字は入れずに止める。
	dispose: () => void
}

// 聞き取った文字は、認識が終わった時点で1回だけ onSpoken に渡す。途中の文字は state の interim にだけ出る。
// 終わるのは、止めたとき、話し終えたとき、エラーのとき。エラーのときは文字を渡さない。
export function createMicController(recognizer: SpeechRecognizer, onChange: (state: MicState) => void, onSpoken: (text: string) => void): MicController {
	let state: MicState = { kind: 'idle' }
	let session: RecognizerSession | null = null
	// 1回ごとに増やす。止めたあとに遅れて届く前の回の出来事を、この数で見分けて捨てる。
	let generation = 0

	const set = (next: MicState) => {
		state = next
		onChange(next)
	}

	const begin = () => {
		const mine = ++generation
		const live = () => mine === generation
		let heard = ''
		let failed = false
		let ended = false
		// iOS の Safari は onend のあともマイクを離さないことがあるので、終わったら abort で確実に離す。1回の認識で1度だけ。
		let released = false
		const release = (target: RecognizerSession | null) => {
			if (released || !target) return
			released = true
			target.abort()
		}
		set({ kind: 'starting' })
		try {
			const started = recognizer.start({
				onStart: () => {
					if (live() && state.kind === 'starting') set({ kind: 'listening', interim: '' })
				},
				onResult: (text) => {
					if (!live() || failed) return
					heard = text
					set({ kind: 'listening', interim: text })
				},
				onError: (code) => {
					if (!live()) return
					const kind = classifyRecognitionError(code)
					if (kind === 'aborted') return
					failed = true
					set({ kind: 'error', error: kind })
					release(session)
				},
				onEnd: () => {
					if (!live()) return
					ended = true
					release(session)
					session = null
					if (failed) return
					const text = heard.trim()
					set({ kind: 'idle' })
					if (text !== '') onSpoken(text)
				},
			})
			// start が返る前に終わっていたら、ここで離す。
			if (ended) release(started)
			else session = started
		} catch {
			session = null
			failed = true
			set({ kind: 'error', error: 'other' })
		}
	}

	return {
		state: () => state,
		toggle: () => {
			if (state.kind === 'listening' || state.kind === 'starting') {
				// 止めると、認識が残りを確定して onEnd が来る。
				session?.stop()
				return
			}
			begin()
		},
		dispose: () => {
			generation++
			const current = session
			session = null
			current?.abort()
		},
	}
}
