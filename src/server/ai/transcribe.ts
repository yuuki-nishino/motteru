import { z } from 'zod'
import { type AudioClip, TRANSCRIBE_MODEL, type Transcriber } from './model'

const TIMEOUT_MS = 30_000

const responseSchema = z.object({
	text: z.string(),
	usage: z
		.object({ input_tokens: z.number().int().min(0).optional(), output_tokens: z.number().int().min(0).optional() })
		.nullish(),
})

const EXTENSIONS: Record<string, string> = {
	'audio/mp4': 'mp4',
	'audio/x-m4a': 'm4a',
	'audio/m4a': 'm4a',
	'audio/aac': 'm4a',
	'audio/webm': 'webm',
	'audio/ogg': 'ogg',
	'audio/wav': 'wav',
	'audio/x-wav': 'wav',
	'audio/mpeg': 'mp3',
	'audio/mp3': 'mp3',
	'audio/flac': 'flac',
}

export const baseType = (contentType: string): string => (contentType.split(';')[0] ?? '').trim().toLowerCase()

export const isSupportedAudio = (contentType: string): boolean => baseType(contentType) in EXTENSIONS

const fileOf = (clip: AudioClip): File => {
	const type = baseType(clip.contentType)
	return new File([clip.bytes], `clip.${EXTENSIONS[type] ?? 'mp4'}`, { type })
}

export const openaiTranscriber =
	(apiKey: string | undefined): Transcriber =>
	async (clip) => {
		if (!apiKey) throw new Error('OPENAI_API_KEY is not set')
		const form = new FormData()
		form.set('model', TRANSCRIBE_MODEL)
		form.set('file', fileOf(clip))
		form.append('languages[]', 'ja')
		const started = Date.now()
		const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
			method: 'POST',
			headers: { authorization: `Bearer ${apiKey}` },
			body: form,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		})
		if (!response.ok) throw new Error(`OpenAI responded ${response.status}: ${(await response.text()).slice(0, 300)}`)
		const parsed = responseSchema.parse(await response.json())
		return {
			text: parsed.text,
			inputTokens: parsed.usage?.input_tokens ?? 0,
			outputTokens: parsed.usage?.output_tokens ?? 0,
			model: TRANSCRIBE_MODEL,
			ms: Date.now() - started,
		}
	}
