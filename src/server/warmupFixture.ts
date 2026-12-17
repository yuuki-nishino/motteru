export const WARMUP_AUDIENCE = 'warmup'
export const WARMUP_ISSUED_AT = new Date('2026-01-01T00:00:00Z')
export const WARMUP_JWKS = { keys: [{"kty":"RSA","n":"yqRIFV9xC66T9YgaG46VlneMmQnnW6arvNYltOoZH0WA1kZug5vMs2xrnct4p8-0PDM0y6T5CeO8S6mVL0nP8MWOoXGxL6HO85qe6tPmCM1hRjmAzdbJFGyn4-sU5vzZJDJmwcDti4198mQS_2Ak0KGorXve-XD1xIvGB5f43TpbjkYwS1xzmtMnkt_Xc8EA68jhc-Byw-HxwnaLfLRc2_OjUP1iHeW3hS75edJwSQZIP_a24blF-OFFf1i5w7o_TGKA7lnWW7abnMD4PIK0XNJPPEIE0hkDOAJO1RUkxc2g4MLMq036SNC7Pid_A5fc3-GvAxnRSd0dO36R3tyBsw","e":"AQAB","kid":"warmup","alg":"RS256","use":"sig"}] }
export const WARMUP_ID_TOKEN =
	'eyJhbGciOiJSUzI1NiIsImtpZCI6Indhcm11cCJ9.eyJpc3MiOiJodHRwczovL2FjY291bnRzLmdvb2dsZS5jb20iLCJhdWQiOiJ3YXJtdXAiLCJzdWIiOiJ3YXJtdXAiLCJlbWFpbCI6Indhcm11cEBleGFtcGxlLmludmFsaWQiLCJuYW1lIjoid2FybXVwIiwiaWF0IjoxNzY3MjI1NjAwLCJleHAiOjE3NjcyMjkyMDB9.D-XWmFuVhIIQELj8SIK5zpjpoTaq-sahmj13H-nwGVonXVhisqA75T0Bqa6fMcCyz9KflavMK51UBTM_Q1NMpfL_h_dBc57L5Hy_ZlUdqgVkoJXdj9oBcYxU7KlL_ltFWhJbEgP-Q-jd4rWXbRhdekSx71EJgJwIUvE6QL62kH3dAsiNOBGM5wYeDu-jIif5WNgVSBIzpuQPTywbJbvPjECzfNBkuE_3wdZ5MOy8BVSNKy5kGvjCJHxeiR4fmKNim_AbnSMNWvL-vuiIAucuIwIIYPbDWXf9koGBNU5HKoedmTCgcCaX9_K-YLrI4IPqsnh05Ap7Cyzrz48MXYgOEA'

// 起動時のウォームアップが、スタブの D1 に読ませる世帯と品目。本物の ID ではない。
export const WARMUP_USER_ID = '00000000-0000-4000-9000-000000000001'
export const WARMUP_HOUSEHOLD_ID = '00000000-0000-4000-9000-000000000002'
export const WARMUP_ITEM_IDS = [
	'00000000-0000-4000-9000-0000000000a1',
	'00000000-0000-4000-9000-0000000000a2',
	'00000000-0000-4000-9000-0000000000a3',
	'00000000-0000-4000-9000-0000000000a4',
	'00000000-0000-4000-9000-0000000000a5',
] as const
const [MILK, EGG, SPINACH, RICE, TISSUE] = WARMUP_ITEM_IDS

// 案の応答と、確認画面から送る反映の本文。どちらも5件の操作で、補充、消費（個数と使い切り）、リストへの追加を含む。
export const WARMUP_TEXT_REPLY = JSON.stringify({
	operations: [
		{ kind: 'restock', item: { kind: 'existing', itemId: MILK }, quantity: 2, expiresOn: '2026-01-10' },
		{ kind: 'consume', item: { kind: 'existing', itemId: EGG }, amount: { quantity: 1 } },
		{ kind: 'consume', item: { kind: 'existing', itemId: SPINACH }, amount: { all: true } },
		{ kind: 'restock', item: { kind: 'existing', itemId: RICE }, quantity: 1, expiresOn: null },
		{ kind: 'addToList', item: { kind: 'existing', itemId: TISSUE }, quantity: null },
	],
})

export const WARMUP_APPLY_BODY = {
	requestId: '00000000-0000-4000-9000-0000000000f1',
	source: 'text',
	newItems: [],
	operations: [
		{ kind: 'restock', item: { kind: 'existing', itemId: MILK }, quantity: 2, expiresOn: '2026-01-10' },
		{ kind: 'consume', itemId: EGG, amount: { quantity: 1 } },
		{ kind: 'consume', itemId: SPINACH, amount: { all: true } },
		{ kind: 'restock', item: { kind: 'existing', itemId: RICE }, quantity: 1, expiresOn: null },
		{ kind: 'addToList', item: { kind: 'existing', itemId: TISSUE }, quantity: null },
	],
}
