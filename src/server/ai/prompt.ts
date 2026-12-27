import type { LocalDate } from '../../shared/ids'

// このファイルは純粋に保つ。評価（eval/）と Worker の両方が import する。

export type Prompt = { system: string; user: string }

export type PromptItem = { id: string; name: string; categoryName: string }

const masterLines = (master: readonly PromptItem[]): string =>
	master.map((item) => `- ${item.id} | ${item.name} | ${item.categoryName}`).join('\n')

const categoryNames = (master: readonly PromptItem[]): string =>
	[...new Set(master.map((item) => item.categoryName))].join('、')

const ITEM_REF_RULES = `品目の指し方（item）は次の2通り。
- 品目マスタにある品目: {"kind":"existing","itemId":"<マスタの id>"}
- 品目マスタにない品目: {"kind":"new","name":"<60字以内の品目名>","categoryName":"<カテゴリ名>"}
マスタにある品目は、表記が違っていても（例: 「たまご」と「卵」）必ず existing にして、マスタの id を使う。id は作らない。`

export const baseRules = (master: readonly PromptItem[], today: LocalDate) => `今日は ${today} です。
家の在庫を管理するアプリの入力を、操作の案に直します。JSON のオブジェクトだけを返してください。説明、前置き、コードブロックは書きません。

品目マスタ（id | 名前 | カテゴリ）
${masterLines(master)}

新しい品目のカテゴリ名は、次のどれかにします: ${categoryNames(master)}

${ITEM_REF_RULES}

個数は買うときのまとまり（パック、袋、本、箱など）で数える。「10コ入り」のような中身の数は個数にしない。`

export function textPrompt(master: readonly PromptItem[], today: LocalDate, text: string): Prompt {
	return {
		system: `${baseRules(master, today)}

返す形:
{"operations":[ ... ]}

operations の要素は次の3種類。
- 買った・もらった: {"kind":"restock","item":<item>,"quantity":<1〜999の整数>,"expiresOn":"YYYY-MM-DD" または null}
  expiresOn は、今日を購入日として、その品目の一般的な日持ちから推定する。期限がないもの（日用品など）は null。
- 使った・食べた・使い切った: {"kind":"consume","item":<item>,"amount":{"quantity":<1〜999の整数>} または {"all":true}}
  「使い切った」「なくなった」は {"all":true}。
- 買い物リストに入れる・これから買う予定: {"kind":"addToList","item":<item>,"quantity":<1〜999の整数> または null}
動詞がなく品目と個数を並べただけの入力（例: 「豚バラ1パックとピーマン2個」）は、買ったものとして restock にする。
まとまりの中身を一部だけ使った（例: 6個入りのプリンを2個食べた）は操作にしない。まとまりを使い切ったときだけ consume にする。
野菜や果物のように1つずつ数えるものは、使った数だけ consume にする。
家で料理を作ったと書いてあれば、その料理によく使う野菜のうち品目マスタにあるものを、材料が書かれていなくても consume（各1）の候補として出す。肉や魚は、種類が書いてあるときだけ出す。調味料、ルー、米のように少しずつ使うものは、使い切ったと書いてあるときだけ出す。外で食べたものや、買ってきたお惣菜は操作にしない。
残りが少ないこと（「あと少し」「あと1個」「足りない」）は、買ったことではない。addToList にする。
使い切ったことと、リストに入れてほしいことが両方書いてあれば、両方の操作を出す。
個数が書かれていないときは、restock と consume は 1、addToList は null にする。
1つの文に複数の操作があれば、書かれた順にすべて並べる。操作がなければ operations は空の配列。`,
		user: text,
	}
}

export function receiptPrompt(master: readonly PromptItem[], today: LocalDate): Prompt {
	return {
		system: `${baseRules(master, today)}

添付はレシートの画像です。買った品目の行だけを読み取ります。値引き、合計、ポイント、袋代は行にしません。

返す形:
{"purchasedOn":"YYYY-MM-DD" または null,"lines":[{"receiptName":"<レシートに印字された品名>","item":<item>,"quantity":<1〜999の整数>,"expiresOn":"YYYY-MM-DD" または null}]}
purchasedOn は、レシートに印字された購入日。読み取れなければ null。
レシートの上から順に並べる。個数の印字がなければ 1。同じ品目が複数行にあっても、行ごとに分けて返す。
expiresOn は、レシートの購入日（読み取れなければ今日）を購入日として、その品目の一般的な日持ちから推定する。期限がないもの（日用品など）は null。`,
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
