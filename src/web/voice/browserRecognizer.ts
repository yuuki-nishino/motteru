import type { SpeechRecognizer } from './mic'

// TypeScript の DOM 型には音声認識がないので、使う分だけ書く。
type RecognitionResult = { 0: { transcript: string } }
type RecognitionEvent = { results: ArrayLike<RecognitionResult> }
type Recognition = {
	lang: string
	continuous: boolean
	interimResults: boolean
	maxAlternatives: number
	onstart: (() => void) | null
	onresult: ((e: RecognitionEvent) => void) | null
	onerror: ((e: { error: string }) => void) | null
	onend: (() => void) | null
	start(): void
	stop(): void
	abort(): void
}
type RecognitionCtor = new () => Recognition

// 音声認識を持たないブラウザでは null。画面はマイクのボタンを出さない。
export function browserSpeechRecognizer(): SpeechRecognizer | null {
	const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
	const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition
	if (!Ctor) return null
	return {
		start: (handlers) => {
			const rec = new Ctor()
			// PR9 で iPhone の Safari で動いた設定（ADR 0010）。1回の発話で終わり、話している間は途中の文字が出る。
			rec.lang = 'ja-JP'
			rec.continuous = false
			rec.interimResults = true
			rec.maxAlternatives = 1
			rec.onstart = handlers.onStart
			rec.onresult = (e) => handlers.onResult(Array.from(e.results, (r) => r[0].transcript).join(''))
			rec.onerror = (e) => handlers.onError(e.error)
			rec.onend = () => {
				// 終わった認識を手放せるように、手続きを外す。
				const onEnd = handlers.onEnd
				rec.onstart = rec.onresult = rec.onerror = rec.onend = null
				onEnd()
			}
			rec.start()
			return {
				stop: () => rec.stop(),
				abort: () => {
					// 終わったあとの abort は無害だが、投げても無視する。
					try {
						rec.abort()
					} catch {}
				},
			}
		},
	}
}
