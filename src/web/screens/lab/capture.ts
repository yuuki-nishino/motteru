// 音声の試験（PR9）の取り込み。ブラウザの音声認識（Web Speech API）と、MediaRecorder の録音を、
// 1回の発話に対して同時にも、別々にも動かせるようにする。
export const MAX_TAKE_MS = 25_000
const RECOGNITION_SETTLE_MS = 8_000
const MIN_CLIP_BYTES = 2_000

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } }
type RecognitionEvent = { results: ArrayLike<RecognitionResult> }
type RecognitionLike = {
	lang: string
	continuous: boolean
	interimResults: boolean
	maxAlternatives: number
	onresult: ((e: RecognitionEvent) => void) | null
	onerror: ((e: { error: string }) => void) | null
	onspeechend: (() => void) | null
	onend: (() => void) | null
	start(): void
	stop(): void
	abort(): void
}
type RecognitionCtor = new () => RecognitionLike

const recognitionCtor = (): RecognitionCtor | null => {
	const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
	return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export const supportsRecognition = (): boolean => recognitionCtor() !== null
export const supportsRecording = (): boolean =>
	typeof MediaRecorder !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'

export type BrowserOutcome = { transcript: string; latencyMs: number; error: string | null }
export type Clip = { blob: Blob; seconds: number; stoppedAt: number }

export type TakeWant = { browser: boolean; clip: boolean }
export type TakeResult = { browser: BrowserOutcome | null; clip: Clip | null; seconds: number }
export type Take = { stop: () => void; result: Promise<TakeResult> }

// マイクを断られた、または使えないときの投げ方。画面が日本語に直す。
export class MicError extends Error {
	constructor(readonly code: 'denied' | 'unsupported' | 'unavailable') {
		super(code)
	}
}

function startRecognizer(): { stop: (at: number) => void; done: Promise<BrowserOutcome> } {
	const Ctor = recognitionCtor()
	if (!Ctor) throw new MicError('unsupported')
	const rec = new Ctor()
	rec.lang = 'ja-JP'
	rec.continuous = false
	rec.interimResults = true
	rec.maxAlternatives = 1
	let text = ''
	let error: string | null = null
	let tapAt = 0
	let speechEndAt = 0
	let finalAt = 0
	let endAt = 0
	let settle: (() => void) | null = null
	const done = new Promise<BrowserOutcome>((resolve) => {
		const finish = () => {
			const base = [tapAt, speechEndAt].filter((t) => t > 0)
			const from = base.length > 0 ? Math.min(...base) : endAt
			const to = finalAt || endAt || performance.now()
			resolve({ transcript: text.trim(), latencyMs: Math.max(0, Math.round(to - from)), error })
		}
		settle = finish
		rec.onresult = (e) => {
			text = Array.from(e.results, (r) => r[0].transcript).join('')
			const last = e.results[e.results.length - 1]
			if (last?.isFinal) finalAt = performance.now()
		}
		rec.onerror = (e) => {
			error = e.error
		}
		rec.onspeechend = () => {
			if (speechEndAt === 0) speechEndAt = performance.now()
		}
		rec.onend = () => {
			endAt = performance.now()
			finish()
		}
	})
	try {
		rec.start()
	} catch {
		throw new MicError('unavailable')
	}
	return {
		stop: (at) => {
			tapAt = at
			try {
				rec.stop()
			} catch {
				// すでに終わっている
			}
			// onend が来ない端末のための保険。
			setTimeout(() => {
				if (endAt === 0) {
					error ??= 'timeout'
					settle?.()
				}
			}, RECOGNITION_SETTLE_MS)
		},
		done,
	}
}

const RECORDER_TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']

function startRecorder(stream: MediaStream): { stop: (at: number) => void; done: Promise<Clip | null> } {
	const type = RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t))
	const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
	const chunks: Blob[] = []
	const startedAt = performance.now()
	let stoppedAt = 0
	const done = new Promise<Clip | null>((resolve) => {
		recorder.ondataavailable = (e) => {
			if (e.data.size > 0) chunks.push(e.data)
		}
		recorder.onerror = () => resolve(null)
		recorder.onstop = () => {
			const blob = new Blob(chunks, { type: recorder.mimeType || type || 'audio/mp4' })
			resolve({ blob, seconds: Math.max(0, (stoppedAt - startedAt) / 1000), stoppedAt })
		}
	})
	recorder.start()
	return {
		stop: (at) => {
			stoppedAt = at
			if (recorder.state !== 'inactive') recorder.stop()
		},
		done,
	}
}

export async function startTake(want: TakeWant): Promise<Take> {
	let stream: MediaStream | null = null
	if (want.clip) {
		if (!supportsRecording()) throw new MicError('unsupported')
		try {
			// 録音を先に開いてから認識を始める。同時のときに認識が同じマイクを共有できるかを試す。
			stream = await navigator.mediaDevices.getUserMedia({ audio: true })
		} catch (error) {
			const name = error instanceof DOMException ? error.name : ''
			throw new MicError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable')
		}
	}
	let recorder: ReturnType<typeof startRecorder> | null = null
	let recognizer: ReturnType<typeof startRecognizer> | null = null
	try {
		if (stream) recorder = startRecorder(stream)
		if (want.browser) recognizer = startRecognizer()
	} catch (error) {
		stream?.getTracks().forEach((t) => t.stop())
		throw error
	}
	let stopped = false
	const startedAt = performance.now()
	let stoppedAt = startedAt
	const stop = () => {
		if (stopped) return
		stopped = true
		const at = performance.now()
		stoppedAt = at
		recognizer?.stop(at)
		recorder?.stop(at)
	}
	const timer = setTimeout(stop, MAX_TAKE_MS)
	const result = (async (): Promise<TakeResult> => {
		const [browser, clip] = await Promise.all([recognizer?.done ?? null, recorder?.done ?? null])
		clearTimeout(timer)
		stream?.getTracks().forEach((t) => t.stop())
		return { browser, clip, seconds: Math.max(0, (stoppedAt - startedAt) / 1000) }
	})()
	return { stop, result }
}

export const clipIsUsable = (clip: Clip | null): boolean => clip !== null && clip.blob.size >= MIN_CLIP_BYTES

// 同時に取った結果が、片方だけ取れていたり、認識がマイクのエラーを返していたら、同時に取れないと見なす。
// 両方が空なだけなら、何も話さなかったのかもしれないので、見なさない。
export function concurrentConflict(result: TakeResult): string | null {
	const browser = result.browser
	const hardError = browser?.error && ['audio-capture', 'service-not-allowed', 'not-allowed', 'aborted'].includes(browser.error)
	if (hardError) return `browser:${browser.error}`
	const speech = browser !== null && browser.transcript !== ''
	const sound = clipIsUsable(result.clip)
	if (speech && !sound) return 'recorder:empty'
	if (!speech && sound && result.clip && result.clip.seconds >= 1.5 && browser?.error === 'no-speech') return 'browser:no-speech'
	return null
}
