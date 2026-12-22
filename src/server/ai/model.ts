// 文章の入力に使うモデルと単価。単価は 2026-12-17 に料金ページで確かめた値（ADR 0008）。
export const TEXT_MODEL = 'gpt-6-luna'
export const USD_PER_MTOK_IN = 0.1
export const USD_PER_MTOK_OUT = 0.5
export const JPY_PER_USD = 155

export type AiImage = { base64: string; mime: 'image/jpeg' }
export type AiCall = { system: string; user: string; image?: AiImage }
export type AiReply = { text: string; inputTokens: number; outputTokens: number; model: string }
export type AiClient = (call: AiCall) => Promise<AiReply>

// 呼んだ時点の単価で、100万分の1円まで数える。
export const costMicroYen = (inputTokens: number, outputTokens: number): number =>
	Math.round(JPY_PER_USD * (inputTokens * USD_PER_MTOK_IN + outputTokens * USD_PER_MTOK_OUT))
