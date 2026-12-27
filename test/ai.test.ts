import { afterEach, describe, expect, it, vi } from 'vitest'
import { costMicroYen } from '../src/server/ai/model'
import { openaiClient } from '../src/server/ai/openai'

afterEach(() => vi.unstubAllGlobals())

describe('costMicroYen', () => {
	it('prices tokens at the gpt-6-luna rates converted at 155 yen per dollar', () => {
		expect(costMicroYen(1_000_000, 0)).toBe(15_500_000)
		expect(costMicroYen(0, 1_000_000)).toBe(77_500_000)
		expect(costMicroYen(2000, 300)).toBe(Math.round(2000 * 15.5 + 300 * 77.5))
		expect(costMicroYen(0, 0)).toBe(0)
	})
})

describe('openaiClient', () => {
	const okBody = { choices: [{ message: { content: '{"operations":[]}' } }], usage: { prompt_tokens: 120, completion_tokens: 8 } }

	it('posts a json_object chat completion and reads the reply and token counts', async () => {
		const fetchMock = vi.fn(async () => Response.json(okBody))
		vi.stubGlobal('fetch', fetchMock)
		const reply = await openaiClient('sk-test')({ system: 'S', user: 'U' })
		expect(reply).toEqual({ text: '{"operations":[]}', inputTokens: 120, outputTokens: 8, model: 'gpt-6-luna' })
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
		expect(url).toBe('https://api.openai.com/v1/chat/completions')
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-test')
		const body = JSON.parse(init.body as string)
		expect(body).toMatchObject({
			model: 'gpt-6-luna',
			max_completion_tokens: 2000,
			response_format: { type: 'json_object' },
			messages: [
				{ role: 'system', content: 'S' },
				{ role: 'user', content: 'U' },
			],
		})
		expect(init.signal).toBeInstanceOf(AbortSignal)
	})

	it('sends the image as a data URL part after the text, and the body is valid JSON even when an item name looks like a placeholder', async () => {
		const fetchMock = vi.fn(async () => Response.json(okBody))
		vi.stubGlobal('fetch', fetchMock)
		const base64 = '/9j/'.padEnd(400_000, 'A+/=')
		// 品目名は世帯の人が自由に付けられ、システムプロンプトに入る。
		const system = 'S __IMAGE_BASE64__'
		await openaiClient('sk-test')({ system, user: 'U"\\ __IMAGE_BASE64__', image: { base64, mime: 'image/jpeg' } })
		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
		const body = JSON.parse(await new Response(init.body).text())
		expect(body.max_completion_tokens).toBe(8192)
		expect(body.messages).toEqual([
			{ role: 'system', content: system },
			{
				role: 'user',
				content: [
					{ type: 'text', text: 'U"\\ __IMAGE_BASE64__' },
					{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } },
				],
			},
		])
	})

	it('throws on a non-2xx response and on a missing key without calling OpenAI', async () => {
		const fetchMock = vi.fn(async () => new Response('nope', { status: 500 }))
		vi.stubGlobal('fetch', fetchMock)
		await expect(openaiClient('sk-test')({ system: 'S', user: 'U' })).rejects.toThrow(/500/)
		fetchMock.mockClear()
		await expect(openaiClient(undefined)({ system: 'S', user: 'U' })).rejects.toThrow(/OPENAI_API_KEY/)
		expect(fetchMock).not.toHaveBeenCalled()
	})
})
