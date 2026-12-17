import { z } from 'zod'

// ステージングだけの音声評価（PR9）。20文を読み上げた結果を、1文・1やり方ごとに1行で貯める。
export const MAX_AUDIO_BYTES = 1_000_000
export const MAX_AUDIO_SECONDS = 60

export const voiceMethodSchema = z.enum(['browser', 'ai'])
export type VoiceMethod = z.infer<typeof voiceMethodSchema>

// concurrent: 1回の発話をブラウザの認識と録音の両方に渡した。sequential: 同じ文を2回読み、1回ずつ別のやり方に渡した。
export const voiceModeSchema = z.enum(['concurrent', 'sequential'])
export type VoiceMode = z.infer<typeof voiceModeSchema>

export const voiceResultSchema = z.object({
	// 端末が作る UUID。送り直しても同じ行になる（再開しても二重に入らない）。
	id: z.uuid(),
	sentenceId: z.string().min(1).max(16),
	method: voiceMethodSchema,
	mode: voiceModeSchema,
	attempt: z.number().int().min(1).max(99),
	transcript: z.string().max(1000),
	latencyMs: z.number().int().min(0).max(300_000),
	audioSeconds: z.number().min(0).max(MAX_AUDIO_SECONDS).nullable(),
	error: z.string().max(64).nullable(),
})
export type VoiceResult = z.infer<typeof voiceResultSchema>

export const voiceResultsRequestSchema = z.object({ results: z.array(voiceResultSchema).min(1).max(4) })
export type VoiceResultsRequest = z.infer<typeof voiceResultsRequestSchema>

export const transcribeResponseSchema = z.object({ text: z.string(), ms: z.number().int().min(0) })
export type TranscribeResponse = z.infer<typeof transcribeResponseSchema>

export const labVoiceStatusSchema = z.object({ enabled: z.literal(true), model: z.string() })
