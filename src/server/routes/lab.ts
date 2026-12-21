import { z } from 'zod'
import { MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, voiceResultsRequestSchema } from '../../shared/labApi'
import { toInstant } from '../../shared/ids'
import { TRANSCRIBE_MODEL, transcribeCostMicroYen } from '../ai/model'
import { isSupportedAudio } from '../ai/transcribe'
import type { HouseholdScope } from '../auth/scope'
import { recordAiUsage } from '../db/repo/proposals'
import { insertVoiceResults } from '../db/repo/lab'
import type { RouteDef } from './route'
import type { Ctx } from './route'

const secondsSchema = z.coerce.number().min(0).max(MAX_AUDIO_SECONDS)

// ステージングだけ。LAB_VOICE が '1' のときだけ routes/index.ts が表に入れる。
async function labStatusRoute(c: Ctx) {
	return c.json({ enabled: true, model: TRANSCRIBE_MODEL })
}

async function transcribeRoute(c: Ctx, scope: HouseholdScope) {
	const contentType = c.req.header('content-type') ?? ''
	const seconds = secondsSchema.safeParse(c.req.query('seconds'))
	if (!isSupportedAudio(contentType) || !seconds.success) return c.json({ error: 'invalid_request' }, 400)
	const declared = Number(c.req.header('content-length') ?? 0)
	if (declared > MAX_AUDIO_BYTES) return c.json({ error: 'too_large' }, 413)
	const bytes = await c.req.arrayBuffer()
	if (bytes.byteLength === 0) return c.json({ error: 'invalid_request' }, 400)
	if (bytes.byteLength > MAX_AUDIO_BYTES) return c.json({ error: 'too_large' }, 413)
	let reply: Awaited<ReturnType<ReturnType<typeof c.var.deps.transcribe>>>
	try {
		reply = await c.var.deps.transcribe(c.env)({ bytes, contentType, seconds: seconds.data })
	} catch (error) {
		console.warn('transcribe failed', error instanceof Error ? error.message : error)
		return c.json({ error: 'ai_unavailable' }, 502)
	}
	await recordAiUsage(
		c.var.db,
		scope.householdId,
		{
			kind: 'transcribe',
			model: reply.model,
			inputTokens: reply.inputTokens,
			outputTokens: reply.outputTokens,
			costMicroYen: transcribeCostMicroYen(seconds.data),
		},
		c.var.deps.now(),
	)
	return c.json({ text: reply.text, ms: reply.ms })
}

async function voiceResultsRoute(c: Ctx, scope: HouseholdScope) {
	const input = voiceResultsRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const userAgent = (c.req.header('user-agent') ?? '').slice(0, 300)
	const stored = await insertVoiceResults(c.var.db, scope, input.data.results, userAgent, toInstant(c.var.deps.now()))
	return c.json({ stored })
}

export const labRoutes: readonly RouteDef[] = [
	{ method: 'GET', path: '/api/lab/voice', access: 'household', denial: 'caller-scoped', handler: labStatusRoute },
	{
		method: 'POST',
		path: '/api/lab/transcribe',
		access: 'household',
		denial: 'caller-scoped',
		handler: transcribeRoute,
	},
	{
		method: 'POST',
		path: '/api/lab/voice-results',
		access: 'household',
		denial: 'caller-scoped',
		denialBody: () => ({
			results: [
				{
					id: crypto.randomUUID(),
					sentenceId: 's01',
					method: 'ai',
					mode: 'sequential',
					attempt: 1,
					transcript: 'x',
					latencyMs: 1,
					audioSeconds: 1,
					error: null,
				},
			],
		}),
		handler: voiceResultsRoute,
	},
]
