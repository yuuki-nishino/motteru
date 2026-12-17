import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { apiKeyFor, type Model, type Vendor } from './models'
import { recordingsDir } from './paths'

export type CallRequest = {
	caseId: string
	system: string
	user: string
	imageBase64?: string
	mime?: string
}

export type CallResult = { text: string; inputTokens: number; outputTokens: number; ms: number }

export type Provider = (model: Model, request: CallRequest, apiKey: string) => Promise<CallResult>

const MAX_OUTPUT_TOKENS = 8192
const TIMEOUT_MS = 120_000

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<{ json: unknown; ms: number }> {
	const started = performance.now()
	const response = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...headers },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	})
	const ms = Math.round(performance.now() - started)
	if (!response.ok) {
		const detail = (await response.text()).slice(0, 200)
		throw new Error(`HTTP ${response.status} ${detail}`)
	}
	return { json: await response.json(), ms }
}

const anthropicResponse = z.object({
	content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
	usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }),
})

const anthropic: Provider = async (model, request, apiKey) => {
	const content = [
		...(request.imageBase64 && request.mime
			? [{ type: 'image', source: { type: 'base64', media_type: request.mime, data: request.imageBase64 } }]
			: []),
		{ type: 'text', text: request.user },
	]
	const { json, ms } = await postJson(
		'https://api.anthropic.com/v1/messages',
		{ 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
		{
			model: model.apiModel,
			max_tokens: MAX_OUTPUT_TOKENS,
			system: request.system,
			messages: [{ role: 'user', content }],
		},
	)
	const parsed = anthropicResponse.parse(json)
	const text = parsed.content.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join('')
	return { text, inputTokens: parsed.usage.input_tokens, outputTokens: parsed.usage.output_tokens, ms }
}

const openaiResponse = z.object({
	choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
	usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }),
})

const openai: Provider = async (model, request, apiKey) => {
	const userContent = [
		{ type: 'text', text: request.user },
		...(request.imageBase64 && request.mime
			? [{ type: 'image_url', image_url: { url: `data:${request.mime};base64,${request.imageBase64}` } }]
			: []),
	]
	const { json, ms } = await postJson(
		'https://api.openai.com/v1/chat/completions',
		{ authorization: `Bearer ${apiKey}` },
		{
			model: model.apiModel,
			max_completion_tokens: MAX_OUTPUT_TOKENS,
			response_format: { type: 'json_object' },
			messages: [
				{ role: 'system', content: request.system },
				{ role: 'user', content: userContent },
			],
		},
	)
	const parsed = openaiResponse.parse(json)
	return {
		text: parsed.choices[0]?.message.content ?? '',
		inputTokens: parsed.usage.prompt_tokens,
		outputTokens: parsed.usage.completion_tokens,
		ms,
	}
}

const geminiResponse = z.object({
	candidates: z
		.array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).optional() }).optional() }))
		.optional(),
	usageMetadata: z.object({
		promptTokenCount: z.number(),
		candidatesTokenCount: z.number().optional(),
		thoughtsTokenCount: z.number().optional(),
	}),
})

const google: Provider = async (model, request, apiKey) => {
	const parts = [
		{ text: request.user },
		...(request.imageBase64 && request.mime ? [{ inlineData: { mimeType: request.mime, data: request.imageBase64 } }] : []),
	]
	const { json, ms } = await postJson(
		`https://generativelanguage.googleapis.com/v1beta/models/${model.apiModel}:generateContent`,
		{ 'x-goog-api-key': apiKey },
		{
			systemInstruction: { parts: [{ text: request.system }] },
			contents: [{ role: 'user', parts }],
			generationConfig: { responseMimeType: 'application/json', maxOutputTokens: MAX_OUTPUT_TOKENS },
		},
	)
	const parsed = geminiResponse.parse(json)
	const text = (parsed.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('')
	const usage = parsed.usageMetadata
	return {
		text,
		inputTokens: usage.promptTokenCount,
		outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
		ms,
	}
}

const recordingSchema = z.object({
	text: z.string(),
	inputTokens: z.number().int().min(0),
	outputTokens: z.number().int().min(0),
	ms: z.number().min(0),
})

const replay: Provider = async (model, request) => {
	const name = `${request.caseId}${model.recordingSuffix ?? ''}.json`
	const file = path.join(recordingsDir, name)
	let raw: string
	try {
		raw = await readFile(file, 'utf8')
	} catch {
		throw new Error(`recording がない: eval/recordings/${name}`)
	}
	return recordingSchema.parse(JSON.parse(raw))
}

export const PROVIDERS: Record<Vendor, Provider> = { anthropic, openai, google, replay }

export async function call(model: Model, request: CallRequest): Promise<CallResult> {
	const apiKey = apiKeyFor(model)
	if (apiKey === null) throw new Error(`${model.id}: API キーの環境変数がない`)
	return PROVIDERS[model.vendor](model, request, apiKey)
}
