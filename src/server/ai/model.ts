// 文章の入力に使うモデルと単価。単価は 2026-12-17 に料金ページで確かめた値（ADR 0008）。
export const TEXT_MODEL = 'gpt-6-luna'
export const USD_PER_MTOK_IN = 0.1
export const USD_PER_MTOK_OUT = 0.5
export const JPY_PER_USD = 155

export type AiCall = { system: string; user: string }
export type AiReply = { text: string; inputTokens: number; outputTokens: number; model: string }
export type AiClient = (call: AiCall) => Promise<AiReply>

// 呼んだ時点の単価で、100万分の1円まで数える。
export const costMicroYen = (inputTokens: number, outputTokens: number): number =>
	Math.round(JPY_PER_USD * (inputTokens * USD_PER_MTOK_IN + outputTokens * USD_PER_MTOK_OUT))

// 音声の文字起こし（PR9）。gpt-transcribe は1分あたり 0.0045 USD。2026-12-18 に料金ページ
// https://developers.openai.com/api/docs/pricing で確かめた。旧モデル（gpt-4o-mini-transcribe は0.003 USD/分で安いが、
// whisper-1 と gpt-4o-transcribe 系と合わせて 2027-02-26 に止まる）は選ばない。
export const TRANSCRIBE_MODEL = 'gpt-transcribe'
export const USD_PER_MINUTE_TRANSCRIBE = 0.0045

export const transcribeCostMicroYen = (seconds: number): number =>
	Math.round((JPY_PER_USD * USD_PER_MINUTE_TRANSCRIBE * seconds * 1_000_000) / 60)

export type AudioClip = { bytes: ArrayBuffer; contentType: string; seconds: number }
export type TranscribeReply = { text: string; inputTokens: number; outputTokens: number; model: string; ms: number }
export type Transcriber = (clip: AudioClip) => Promise<TranscribeReply>
