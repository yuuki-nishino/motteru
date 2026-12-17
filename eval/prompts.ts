import type { LocalDate } from '../src/shared/ids'
import { baseRules, type Prompt } from '../src/server/ai/prompt'
import type { MasterItem } from './schemas'

export { type Prompt, textPrompt } from '../src/server/ai/prompt'

export function receiptPrompt(master: readonly MasterItem[], today: LocalDate): Prompt {
	return {
		system: `${baseRules(master, today)}

添付はレシートの画像です。買った品目の行だけを読み取ります。値引き、合計、ポイント、袋代は行にしません。

返す形:
{"lines":[{"receiptName":"<レシートに印字された品名>","item":<item>,"quantity":<1〜999の整数>}]}
レシートの上から順に並べる。個数の印字がなければ 1。同じ品目が複数行にあっても、行ごとに分けて返す。`,
		user: 'このレシートを読み取ってください。',
	}
}

export function expiryPrompt(itemName: string, categoryName: string, purchasedOn: LocalDate): Prompt {
	return {
		system: `家で保管する食品や日用品の消費期限・賞味期限を推定します。JSON のオブジェクトだけを返してください。説明やコードブロックは書きません。

返す形: {"expiresOn":"YYYY-MM-DD"}
購入日から、一般的な未開封の日持ちを足した日付にする。期限がないもの（洗剤など）は {"expiresOn":null}。`,
		user: `品目: ${itemName}\nカテゴリ: ${categoryName}\n購入日: ${purchasedOn}`,
	}
}
