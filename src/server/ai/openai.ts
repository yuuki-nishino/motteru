import { z } from 'zod'
import { type AiClient, type AiImage, TEXT_MODEL } from './model'

// レシートは行ごとに品目と期限を返すので長い。実物の24行のレシートで出力が 3848 トークン、約21秒かかった（2026-12-25 の評価）。
const MAX_OUTPUT_TOKENS = { text: 2000, image: 8192 }
const TIMEOUT_MS = { text: 30_000, image: 60_000 }

const responseSchema = z.object({
	choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
	usage: z.object({ prompt_tokens: z.number().int().min(0), completion_tokens: z.number().int().min(0) }),
})

const userParts = (text: string, image: AiImage) => [
	{ type: 'text', text },
	{ type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } },
]

export const openaiClient =
	(apiKey: string | undefined): AiClient =>
	async ({ system, user, image }) => {
		if (!apiKey) throw new Error('OPENAI_API_KEY is not set')
		// 画像の base64（数百 KB）を JSON.stringify に通さず、Blob でつなぐ。ステージングで 378 KB の画像の CPU 時間の中央値が 13ms から 9.5ms になった（各10回）。
		// 品目名などの文字が目印と重ならないよう、目印は呼ぶたびに作る。
		const slot = `__image_${crypto.randomUUID()}__`
		const json = JSON.stringify({
			model: TEXT_MODEL,
			max_completion_tokens: MAX_OUTPUT_TOKENS[image ? 'image' : 'text'],
			response_format: { type: 'json_object' },
			messages: [
				{ role: 'system', content: system },
				{ role: 'user', content: image ? userParts(user, { ...image, base64: slot }) : user },
			],
		})
		const [head, tail] = json.split(slot) as [string, string?]
		const body = image && tail !== undefined ? new Blob([head, image.base64, tail]) : json
		const response = await fetch('https://api.openai.com/v1/chat/completions', {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
			body,
			signal: AbortSignal.timeout(TIMEOUT_MS[image ? 'image' : 'text']),
		})
		if (!response.ok) throw new Error(`OpenAI responded ${response.status}`)
		const parsed = responseSchema.parse(await response.json())
		return {
			text: parsed.choices[0]?.message.content ?? '',
			inputTokens: parsed.usage.prompt_tokens,
			outputTokens: parsed.usage.completion_tokens,
			model: TEXT_MODEL,
		}
	}
