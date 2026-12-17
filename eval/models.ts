export type Vendor = 'anthropic' | 'openai' | 'google' | 'replay'

export type Model = {
	id: string
	vendor: Vendor
	apiModel: string
	usdPerMTokIn: number
	usdPerMTokOut: number
	image: boolean
	pricingUrl: string
	pricedOn: string
	// replay だけが使う。recordings/<suite>.<id><recordingSuffix>.json を読む
	recordingSuffix?: string
}

export const VENDOR_KEY_ENV: Record<Vendor, string | null> = {
	anthropic: 'ANTHROPIC_API_KEY',
	openai: 'OPENAI_API_KEY',
	google: 'GEMINI_API_KEY',
	replay: null,
}

// 単価は USD / 100万トークン。pricedOn が日付のものは、その日に料金ページの本文で確かめた値。
// 'unverified' は、ページが途中で切れて本文で確かめられなかった値。流す前に料金ページで確かめる。
// Haiku 5.5 は10万トークンを超えるプロンプトで単価が上がるが、この評価のプロンプトは届かない。
// Gemini の Flash-Lite には無料枠がある（入力の内容が製品の改善に使われる）。表の単価は有料枠の値。
export const MODELS: readonly Model[] = [
	{
		id: 'claude-haiku-5-5',
		vendor: 'anthropic',
		apiModel: 'claude-haiku-5-5',
		usdPerMTokIn: 0.1,
		usdPerMTokOut: 0.5,
		image: true,
		pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
		pricedOn: '2026-12-17',
	},
	{
		id: 'claude-sonnet-5-5',
		vendor: 'anthropic',
		apiModel: 'claude-sonnet-5-5',
		usdPerMTokIn: 2,
		usdPerMTokOut: 10,
		image: true,
		pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
		pricedOn: '2026-12-17',
	},
	{
		id: 'gpt-6-luna',
		vendor: 'openai',
		apiModel: 'gpt-6-luna',
		usdPerMTokIn: 0.1,
		usdPerMTokOut: 0.5,
		image: true,
		pricingUrl: 'https://developers.openai.com/api/docs/pricing',
		pricedOn: '2026-12-17',
	},
	{
		id: 'gpt-6.1-terra',
		vendor: 'openai',
		apiModel: 'gpt-6.1-terra',
		usdPerMTokIn: 1,
		usdPerMTokOut: 5,
		image: true,
		pricingUrl: 'https://developers.openai.com/api/docs/pricing',
		pricedOn: '2026-12-17',
	},
	{
		id: 'gpt-5.4-nano',
		vendor: 'openai',
		apiModel: 'gpt-5.4-nano',
		usdPerMTokIn: 0.2,
		usdPerMTokOut: 1.25,
		image: true,
		pricingUrl: 'https://developers.openai.com/api/docs/pricing',
		pricedOn: '2026-12-17',
	},
	{
		id: 'gemini-3.1-flash-lite',
		vendor: 'google',
		apiModel: 'gemini-3.1-flash-lite',
		usdPerMTokIn: 0.25,
		usdPerMTokOut: 1.5,
		image: true,
		pricingUrl: 'https://aistudio.google.com/docs/pricing',
		pricedOn: 'unverified',
	},
	{
		id: 'gemini-2.5-flash-lite',
		vendor: 'google',
		apiModel: 'gemini-2.5-flash-lite',
		usdPerMTokIn: 0.1,
		usdPerMTokOut: 0.4,
		image: true,
		pricingUrl: 'https://aistudio.google.com/docs/pricing',
		pricedOn: 'unverified',
	},
	{
		id: 'replay',
		vendor: 'replay',
		apiModel: 'replay',
		usdPerMTokIn: 0.1,
		usdPerMTokOut: 0.5,
		image: true,
		pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
		pricedOn: 'sample',
	},
	{
		id: 'replay-strong',
		vendor: 'replay',
		apiModel: 'replay-strong',
		usdPerMTokIn: 1,
		usdPerMTokOut: 5,
		image: true,
		pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
		pricedOn: 'sample',
		recordingSuffix: '.strong',
	},
]

// フォールバックのチェーン。primary を先に呼び、応答が使えなければ secondary の応答に替える（トリガーは score.ts の needsFallback）。
// 追加の API 呼び出しはしない。両方のモデルで流した結果から、チェーンの結果を組み立てる（eval/chain.ts）。
export type Fallback = { id: string; primary: string; secondary: string }

export const FALLBACKS: readonly Fallback[] = [
	{ id: 'gpt-6-luna+gpt-6.1-terra', primary: 'gpt-6-luna', secondary: 'gpt-6.1-terra' },
	{ id: 'replay+replay-strong', primary: 'replay', secondary: 'replay-strong' },
]

export const findFallback = (id: string): Fallback | undefined => FALLBACKS.find((f) => f.id === id)

export const fallbackLabel = (fallback: Pick<Fallback, 'primary' | 'secondary'>): string =>
	`${fallback.primary} → ${fallback.secondary}（フォールバック）`

export const findModel = (id: string): Model | undefined => MODELS.find((m) => m.id === id)

export const apiKeyFor = (model: Model): string | null => {
	const env = VENDOR_KEY_ENV[model.vendor]
	return env === null ? '' : (process.env[env] ?? null)
}
