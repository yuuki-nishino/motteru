import type { LocalDate } from '../src/shared/ids'
import { baseRules, type Prompt } from '../src/server/ai/prompt'
import type { MasterItem } from './schemas'

export { expiryPrompt, type Prompt, textPrompt } from '../src/server/ai/prompt'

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
