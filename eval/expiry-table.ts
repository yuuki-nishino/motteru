import type { LocalDate } from '../src/shared/ids'
import { addDays } from '../src/shared/stock'

export type ExpiryItem = { name: string; categoryName: string; kind?: string | undefined }

type Rule = { keywords: readonly string[]; days: number | null }

// 品目名のキーワード。上にあるものを先に当てる。days が null のものは期限がない。
const NAME_RULES: readonly Rule[] = [
	{ keywords: ['ひき肉', '挽き肉', '刺身', '鮮魚', '生魚', 'もやし'], days: 2 },
	{ keywords: ['鶏', '豚', '牛肉', '肉', '魚', '鮭', 'サバ', 'エビ'], days: 3 },
	{ keywords: ['食パン', 'パン', '豆腐', '油揚げ', '生クリーム'], days: 4 },
	{ keywords: ['牛乳', 'ヨーグルト', 'チーズ', 'ハム', 'ベーコン', 'ソーセージ', '納豆'], days: 7 },
	{ keywords: ['レタス', 'キャベツ', 'ほうれん草', '小松菜', 'トマト', 'きゅうり', 'ナス', 'ピーマン', 'ネギ'], days: 7 },
	{ keywords: ['卵', 'たまご'], days: 14 },
	{ keywords: ['にんじん', '人参', '大根', 'じゃがいも', '玉ねぎ', 'りんご'], days: 21 },
	{ keywords: ['味噌', 'みそ', 'ケチャップ', 'マヨネーズ', 'ドレッシング', 'ジャム'], days: 120 },
	{ keywords: ['醤油', 'しょうゆ', 'みりん', '酢', '油', 'ソース'], days: 180 },
	{ keywords: ['砂糖', '塩', '小麦粉', '片栗粉', '米', 'パスタ', '乾麺', 'カレールウ'], days: 365 },
	{ keywords: ['洗剤', 'シャンプー', 'トイレットペーパー', 'ティッシュ', 'ラップ', 'スポンジ', '歯磨き'], days: null },
]

// 名前が当たらなかったときの、カテゴリごとの目安日数。
const CATEGORY_DAYS: Readonly<Record<string, number | null>> = {
	生鮮食品: 5,
	調味料: 180,
	その他食材: 90,
	日用品: null,
}

const UNKNOWN_DAYS = 30

// item.kind は名前より先に当てる。DB に列はないので、書き出した品目に手で足したときだけ効く。
export const KIND_DAYS: Readonly<Record<string, number | null>> = {
	dairy: 7,
	egg: 14,
	meat: 3,
	fish: 2,
	vegetable: 7,
	bread: 4,
	seasoning: 180,
	dry: 365,
	household: null,
}

export function shelfLifeDays(item: ExpiryItem): number | null {
	if (item.kind !== undefined && item.kind in KIND_DAYS) return KIND_DAYS[item.kind] ?? null
	const byName = NAME_RULES.find((rule) => rule.keywords.some((word) => item.name.includes(word)))
	if (byName) return byName.days
	return item.categoryName in CATEGORY_DAYS ? (CATEGORY_DAYS[item.categoryName] ?? null) : UNKNOWN_DAYS
}

export function estimateExpiry(item: ExpiryItem, purchasedOn: LocalDate): LocalDate | null {
	const days = shelfLifeDays(item)
	return days === null ? null : addDays(purchasedOn, days)
}
