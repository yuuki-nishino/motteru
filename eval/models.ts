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
}

export const VENDOR_KEY_ENV: Record<Vendor, string | null> = {
	anthropic: 'ANTHROPIC_API_KEY',
	openai: 'OPENAI_API_KEY',
	google: 'GEMINI_API_KEY',
	replay: null,
}

// 単価は USD / 100万トークン。pricedOn が日付でないものは、料金ページで確かめていない仮の値。
export const MODELS: readonly Model[] = [
	{
		id: 'claude-haiku-5-5',
		vendor: 'anthropic',
		apiModel: 'claude-haiku-5-5',
		usdPerMTokIn: 0.1,
		usdPerMTokOut: 0.5,
		image: true,
		pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
		pricedOn: 'unverified',
	},
	{
		id: 'claude-haiku-4-5',
		vendor: 'anthropic',
		apiModel: 'claude-haiku-4-5',
		usdPerMTokIn: 1,
		usdPerMTokOut: 5,
		image: true,
		pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
		pricedOn: 'unverified',
	},
	{
		id: 'claude-sonnet-5-5',
		vendor: 'anthropic',
		apiModel: 'claude-sonnet-5-5',
		usdPerMTokIn: 2,
		usdPerMTokOut: 10,
		image: true,
		pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
		pricedOn: 'unverified',
	},
	{
		id: 'gpt-5-nano',
		vendor: 'openai',
		apiModel: 'gpt-5-nano',
		usdPerMTokIn: 0.05,
		usdPerMTokOut: 0.4,
		image: true,
		pricingUrl: 'https://openai.com/api/pricing/',
		pricedOn: 'unverified',
	},
	{
		id: 'gpt-5-mini',
		vendor: 'openai',
		apiModel: 'gpt-5-mini',
		usdPerMTokIn: 0.25,
		usdPerMTokOut: 2,
		image: true,
		pricingUrl: 'https://openai.com/api/pricing/',
		pricedOn: 'unverified',
	},
	{
		id: 'gemini-2.5-flash-lite',
		vendor: 'google',
		apiModel: 'gemini-2.5-flash-lite',
		usdPerMTokIn: 0.1,
		usdPerMTokOut: 0.4,
		image: true,
		pricingUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
		pricedOn: 'unverified',
	},
	{
		id: 'gemini-2.5-flash',
		vendor: 'google',
		apiModel: 'gemini-2.5-flash',
		usdPerMTokIn: 0.3,
		usdPerMTokOut: 2.5,
		image: true,
		pricingUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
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
]

export const findModel = (id: string): Model | undefined => MODELS.find((m) => m.id === id)

export const apiKeyFor = (model: Model): string | null => {
	const env = VENDOR_KEY_ENV[model.vendor]
	return env === null ? '' : (process.env[env] ?? null)
}
