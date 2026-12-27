import { stockResponseSchema } from '../../shared/api'
import { aiUsageResponseSchema, applyProposalRequestSchema, MAX_RECEIPT_BYTES, receiptProposalResponseSchema, textProposalRequestSchema } from '../../shared/proposalApi'
import { toInstant } from '../../shared/ids'
import { todayInTokyo } from '../../shared/stock'
import type { AiClient } from '../ai/model'
import { proposeReceipt } from '../ai/proposeReceipt'
import { proposeText } from '../ai/proposeText'
import type { HouseholdScope } from '../auth/scope'
import { applyProposal } from '../commands/applyProposal'
import { usageSince } from '../db/repo/proposals'
import type { Ctx } from './route'
import { hasTestSecret } from './testSecret'

const E2E_REPLY_HEADER = 'x-e2e-ai-reply'

const decodeBase64Utf8 = (value: string): string => {
	const binary = atob(value)
	return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)))
}

// ステージングの E2E は、記録した応答をヘッダで渡す。秘密が合うときだけ、OpenAI を呼ばずにそれを使う。
export async function aiFor(c: Ctx): Promise<AiClient> {
	const header = c.req.header(E2E_REPLY_HEADER)
	if (header === undefined || !(await hasTestSecret(c))) return c.var.deps.ai(c.env)
	const text = decodeBase64Utf8(header)
	return async () => ({ text, inputTokens: 0, outputTokens: 0, model: 'e2e-replay' })
}

export async function textProposalRoute(c: Ctx, scope: HouseholdScope) {
	const input = textProposalRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const ai = await aiFor(c).catch(() => null)
	if (!ai) return c.json({ error: 'invalid_request' }, 400)
	const result = await proposeText(c.var.db, scope, ai, input.data.text, c.var.deps.now())
	switch (result.kind) {
		case 'ok':
			return c.json(result.response)
		case 'unparseable':
			return c.json({ error: 'unparseable' }, 422)
		case 'unavailable':
			return c.json({ error: 'ai_unavailable' }, 502)
	}
}

const isJpeg = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff

export async function receiptProposalRoute(c: Ctx, scope: HouseholdScope) {
	if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'image/jpeg') return c.json({ error: 'invalid_request' }, 400)
	if (Number(c.req.header('content-length')) > MAX_RECEIPT_BYTES) return c.json({ error: 'image_too_large' }, 413)
	const bytes = new Uint8Array(await c.req.arrayBuffer())
	if (bytes.length > MAX_RECEIPT_BYTES) return c.json({ error: 'image_too_large' }, 413)
	if (bytes.length === 0 || !isJpeg(bytes)) return c.json({ error: 'invalid_request' }, 400)
	const ai = await aiFor(c).catch(() => null)
	if (!ai) return c.json({ error: 'invalid_request' }, 400)
	const result = await proposeReceipt(c.var.db, scope, ai, bytes, c.var.deps.now())
	switch (result.kind) {
		case 'ok':
			return c.json(receiptProposalResponseSchema.parse(result.response))
		case 'unparseable':
			return c.json({ error: 'unparseable' }, 422)
		case 'unavailable':
			return c.json({ error: 'ai_unavailable' }, 502)
	}
}

const startOfMonthInTokyo = (now: Date) => toInstant(new Date(`${todayInTokyo(now).slice(0, 7)}-01T00:00:00+09:00`))

export async function aiUsageRoute(c: Ctx, scope: HouseholdScope) {
	const usage = await usageSince(c.var.db, scope, startOfMonthInTokyo(c.var.deps.now()))
	return c.json(aiUsageResponseSchema.parse(usage))
}

export async function applyProposalRoute(c: Ctx, scope: HouseholdScope) {
	const input = applyProposalRequestSchema.safeParse(await c.req.json().catch(() => null))
	if (!input.success) return c.json({ error: 'invalid_request' }, 400)
	const now = c.var.deps.now()
	if (input.data.source === 'receipt' && input.data.purchasedOn !== null && input.data.purchasedOn > todayInTokyo(now)) {
		return c.json({ error: 'invalid_request' }, 400)
	}
	const result = await applyProposal(c.var.db, scope, input.data, now)
	switch (result.kind) {
		case 'ok':
		case 'duplicate':
			return c.json(stockResponseSchema.parse({ items: result.items }))
		case 'itemNotFound':
			return c.json({ error: 'itemNotFound' }, 404)
		case 'insufficient_stock':
			return c.json({ error: 'insufficient_stock', itemId: result.itemId, available: result.available }, 409)
		case 'conflict':
			return c.json({ error: 'conflict' }, 409)
	}
}
