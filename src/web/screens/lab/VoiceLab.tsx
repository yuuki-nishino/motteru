import { useCallback, useEffect, useRef, useState } from 'react'
import type { VoiceMethod, VoiceMode, VoiceResult } from '../../../shared/labApi'
import sentencesJson from '../../../../eval/voice/sentences.json'
import {
	MicError,
	type Take,
	type TakeResult,
	clipIsUsable,
	concurrentConflict,
	startTake,
	supportsRecognition,
	supportsRecording,
} from './capture'
import { type LabStatus, fetchLabStatus, saveResults, transcribe } from './labClient'

const sentences: readonly { id: string; text: string }[] = sentencesJson

const KEY = {
	index: 'voicelab.index',
	mode: 'voicelab.mode',
	pending: 'voicelab.pending',
	attempts: 'voicelab.attempts',
	probed: 'voicelab.probed',
} as const

function load<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(key)
		return raw === null ? fallback : (JSON.parse(raw) as T)
	} catch {
		return fallback
	}
}
const store = (key: string, value: unknown) => {
	try {
		localStorage.setItem(key, JSON.stringify(value))
	} catch {
		// 保存できなくても試験は続けられる
	}
}

type Out = { transcript: string; latencyMs: number; error: string | null; seconds: number | null }
type Outs = { browser?: Out; ai?: Out }
type Phase = 'idle' | 'recording' | 'working' | 'result'

const micMessage = (error: MicError): string => {
	switch (error.code) {
		case 'denied':
			return 'マイクの許可が必要です。設定アプリの Safari、または、サイトの設定でマイクを許可してから、もう一度押してください。'
		case 'unsupported':
			return 'この端末のブラウザは、この取り方に必要な機能に対応していません。'
		case 'unavailable':
			return 'マイクを開始できませんでした。ほかのアプリがマイクを使っていないか確かめて、もう一度押してください。'
	}
}

const recognitionMessage = (code: string | null): string | null => {
	if (code === 'not-allowed' || code === 'service-not-allowed') {
		return '音声認識の許可が必要です。設定アプリの「プライバシーとセキュリティ」の「音声認識」、または「Siri と音声入力」を確かめてください。'
	}
	if (code === 'audio-capture') return 'マイクの音を取れませんでした。'
	return null
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} 秒`

export function VoiceLab() {
	const [status, setStatus] = useState<LabStatus | null>(null)
	const [index, setIndex] = useState(() => Math.min(load<number>(KEY.index, 0), sentences.length))
	const [mode, setMode] = useState<VoiceMode>(() => load<VoiceMode>(KEY.mode, 'concurrent'))
	const [step, setStep] = useState<VoiceMethod>('browser')
	const [phase, setPhase] = useState<Phase>('idle')
	const [outs, setOuts] = useState<Outs>({})
	const [notice, setNotice] = useState<string | null>(null)
	const [problem, setProblem] = useState<string | null>(null)
	const [mustRedo, setMustRedo] = useState(false)
	const [unsent, setUnsent] = useState(() => load<VoiceResult[]>(KEY.pending, []).length)
	const take = useRef<Take | null>(null)
	const attempt = useRef(0)
	const flushing = useRef<Promise<void> | null>(null)

	const flush = useCallback(async () => {
		if (flushing.current) return flushing.current
		const run = (async () => {
			for (;;) {
				const pending = load<VoiceResult[]>(KEY.pending, [])
				const chunk = pending.slice(0, 4)
				if (chunk.length === 0) break
				if (!(await saveResults(chunk))) break
				const ids = new Set(chunk.map((r) => r.id))
				store(KEY.pending, load<VoiceResult[]>(KEY.pending, []).filter((r) => !ids.has(r.id)))
			}
			setUnsent(load<VoiceResult[]>(KEY.pending, []).length)
		})()
		flushing.current = run.finally(() => {
			flushing.current = null
		})
		return flushing.current
	}, [])

	const enqueue = useCallback(
		(rows: VoiceResult[]) => {
			store(KEY.pending, [...load<VoiceResult[]>(KEY.pending, []), ...rows])
			setUnsent(load<VoiceResult[]>(KEY.pending, []).length)
			void flush()
		},
		[flush],
	)

	useEffect(() => {
		fetchLabStatus().then(setStatus, () => setStatus({ kind: 'off' }))
	}, [])

	useEffect(() => {
		if (status?.kind !== 'enabled') return
		void flush()
		// どちらかが使えない端末は、その事実を1行だけ記録する（動く、動かないの根拠になる）。
		if (!load<boolean>(KEY.probed, false) && (!supportsRecognition() || !supportsRecording())) {
			store(KEY.probed, true)
			enqueue(
				(['browser', 'ai'] as const)
					.filter((m) => (m === 'browser' ? !supportsRecognition() : !supportsRecording()))
					.map((method) => ({
						id: crypto.randomUUID(),
						sentenceId: 'probe',
						method,
						mode: 'sequential' as const,
						attempt: 1,
						transcript: '',
						latencyMs: 0,
						audioSeconds: null,
						error: 'unsupported',
					})),
			)
		}
	}, [status, flush, enqueue])

	const sentence = sentences[index]
	const row = (method: VoiceMethod, rowMode: VoiceMode, out: Out, conflict: string | null): VoiceResult => ({
		id: crypto.randomUUID(),
		sentenceId: sentence?.id ?? 'unknown',
		method,
		mode: rowMode,
		attempt: attempt.current,
		transcript: out.transcript,
		latencyMs: out.latencyMs,
		audioSeconds: out.seconds,
		error: (out.error ?? (conflict ? `conflict:${conflict}` : null))?.slice(0, 64) ?? null,
	})

	const aiOut = async (result: TakeResult): Promise<Out> => {
		const clip = result.clip
		if (!clip || !clipIsUsable(clip)) return { transcript: '', latencyMs: 0, error: 'empty_clip', seconds: clip?.seconds ?? null }
		const outcome = await transcribe(clip.blob, clip.seconds)
		const latencyMs = Math.round(performance.now() - clip.stoppedAt)
		if (outcome.kind === 'failed') return { transcript: '', latencyMs, error: outcome.error, seconds: clip.seconds }
		return { transcript: outcome.reply.text.trim(), latencyMs, error: null, seconds: clip.seconds }
	}
	const browserOut = (result: TakeResult): Out => {
		const b = result.browser
		return { transcript: b?.transcript ?? '', latencyMs: b?.latencyMs ?? 0, error: b?.error ?? null, seconds: result.clip?.seconds ?? result.seconds }
	}

	const begin = async () => {
		if (!sentence) return
		setProblem(null)
		const first = mode === 'concurrent' || step === 'browser'
		if (first && phase === 'idle' && Object.keys(outs).length === 0) {
			const attempts = load<Record<string, number>>(KEY.attempts, {})
			attempt.current = (attempts[sentence.id] ?? 0) + 1
			store(KEY.attempts, { ...attempts, [sentence.id]: attempt.current })
		}
		const want = mode === 'concurrent' ? { browser: true, clip: true } : { browser: step === 'browser', clip: step === 'ai' }
		try {
			take.current = await startTake(want)
			setPhase('recording')
		} catch (error) {
			setProblem(error instanceof MicError ? micMessage(error) : 'うまく始められませんでした。')
		}
	}

	const end = async () => {
		const current = take.current
		if (!current) return
		take.current = null
		setPhase('working')
		current.stop()
		const result = await current.result
		const recognitionProblem = recognitionMessage(result.browser?.error ?? null)
		if (mode === 'concurrent') {
			const conflict = concurrentConflict(result)
			const [b, a] = [browserOut(result), await aiOut(result)]
			enqueue([row('browser', 'concurrent', b, conflict), row('ai', 'concurrent', a, conflict)])
			setOuts({ browser: b, ai: a })
			if (conflict) {
				store(KEY.mode, 'sequential')
				setMode('sequential')
				setMustRedo(true)
				setNotice(`同時には取れませんでした（${conflict}）。次から「2回読む」に切り替えました。この文は、もう一度読み直してください。`)
			}
			if (recognitionProblem) setProblem(recognitionProblem)
			setPhase('result')
			return
		}
		if (step === 'browser') {
			const b = browserOut(result)
			enqueue([row('browser', 'sequential', b, null)])
			setOuts({ browser: b })
			setProblem(recognitionProblem)
			setStep('ai')
			setPhase('idle')
			return
		}
		const a = await aiOut(result)
		enqueue([row('ai', 'sequential', a, null)])
		setOuts((prev) => ({ ...prev, ai: a }))
		setPhase('result')
	}

	const redo = () => {
		setOuts({})
		setStep('browser')
		setMustRedo(false)
		setPhase('idle')
		setProblem(null)
	}

	const next = () => {
		const to = index + 1
		store(KEY.index, to)
		setIndex(to)
		setNotice(null)
		redo()
	}

	const changeMode = (to: VoiceMode) => {
		store(KEY.mode, to)
		setMode(to)
		setNotice(null)
		redo()
	}

	if (status === null) return <div className="screen" aria-busy="true" />
	if (status.kind === 'unauthenticated') {
		return (
			<main className="screen center">
				<p>ログインしてから開いてください。</p>
				<a className="btn pri" href="/api/auth/google/login">
					Google でログイン
				</a>
			</main>
		)
	}
	if (status.kind === 'off') {
		return (
			<main className="screen center">
				<p>この画面は、ステージングで世帯に入っているときだけ使えます。</p>
				<a className="btn" href="/">
					ホームへ
				</a>
			</main>
		)
	}
	if (!supportsRecognition() && !supportsRecording()) {
		return (
			<main className="screen center">
				<h1>音声の試験</h1>
				<p>このブラウザは、音声認識も録音も使えません。この結果は記録しました。</p>
			</main>
		)
	}
	if (!sentence) {
		return (
			<main className="screen center">
				<h1>おわりました</h1>
				<p>{sentences.length}文を読みました。{unsent > 0 ? `まだ送れていない結果が ${unsent} 件あります。電波のよいところでこの画面を開き直してください。` : '結果はすべて送れました。'}</p>
				<button type="button" className="btn" onClick={() => { store(KEY.index, 0); setIndex(0); redo() }}>
					最初から読み直す
				</button>
			</main>
		)
	}

	const prompt =
		mode === 'concurrent'
			? '1回で、ブラウザの認識と録音の両方に渡します。'
			: step === 'browser'
				? '1回目：ブラウザの認識に読み上げます。'
				: '2回目：もう一度同じ文を読みます（AI に渡す録音）。'

	return (
		<main className="screen lab" lang="ja">
			<header className="lab-head">
				<span>音声の試験（ステージング専用）</span>
				<span aria-live="polite">
					{index + 1} / {sentences.length}
				</span>
			</header>
			<p className="lab-sentence">{sentence.text}</p>
			<fieldset className="lab-mode" disabled={phase !== 'idle' || Object.keys(outs).length > 0}>
				<legend>取り方</legend>
				<label>
					<input type="radio" name="mode" checked={mode === 'concurrent'} onChange={() => changeMode('concurrent')} />
					同時に取る
				</label>
				<label>
					<input type="radio" name="mode" checked={mode === 'sequential'} onChange={() => changeMode('sequential')} />
					2回読む
				</label>
			</fieldset>
			{notice && <p className="lab-notice" role="status">{notice}</p>}
			{problem && <p className="error" role="alert">{problem}</p>}
			{phase !== 'result' && (
				<>
					<p className="lab-hint">{prompt}</p>
					{outs.browser && mode === 'sequential' && <p className="lab-hint">ブラウザの結果：{outs.browser.transcript || '（空）'}</p>}
					{phase === 'recording' ? (
						<button type="button" className="btn pri lab-big" onClick={end}>
							停止
						</button>
					) : (
						<button type="button" className="btn pri lab-big" onClick={begin} disabled={phase === 'working'}>
							{phase === 'working' ? '文字にしています…' : '開始'}
						</button>
					)}
				</>
			)}
			{phase === 'result' && (
				<section className="lab-result" aria-label="結果">
					<dl>
						<dt>ブラウザの音声認識</dt>
						<dd data-testid="browser-text">{outs.browser?.transcript || '（空）'}</dd>
						<dd className="lab-meta">{outs.browser ? `${seconds(outs.browser.latencyMs)}${outs.browser.error ? `・${outs.browser.error}` : ''}` : ''}</dd>
						<dt>AI の文字起こし</dt>
						<dd data-testid="ai-text">{outs.ai?.transcript || '（空）'}</dd>
						<dd className="lab-meta">{outs.ai ? `${seconds(outs.ai.latencyMs)}${outs.ai.error ? `・${outs.ai.error}` : ''}` : ''}</dd>
					</dl>
					<div className="actions">
						<button type="button" className="btn" onClick={redo}>
							やり直す
						</button>
						{!mustRedo && (
							<button type="button" className="btn pri" onClick={next}>
								次へ
							</button>
						)}
					</div>
				</section>
			)}
			{unsent > 0 && <p className="lab-hint">送れていない結果：{unsent} 件（つながると自動で送ります）</p>}
		</main>
	)
}
