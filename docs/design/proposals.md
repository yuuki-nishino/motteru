# 文章入力の案と反映（PR8）

文章から AI が案を作り、確認画面で直してから反映するまでの、データの形とサーバーの流れを書く。型とコマンドの全体は [domain-model.md](domain-model.md)、モデルの選定は [ADR 0008](../adr/0008-ai-models.md)、評価のスクリプトは [ai-eval.md](ai-eval.md) にある。

## 流れ

1. 入力シートで文章を書き、「案を作る」で `POST /api/proposals/text` を呼ぶ。
2. サーバーは世帯の品目マスタを読み、プロンプトを作って `gpt-6-luna` を呼ぶ。呼んだら成否にかかわらず `ai_usage` に1行書く。文章は保存しない。
3. 応答を `parseProposal` で読む。形が合わない、または品目マスタにない品目 ID を指していたら 422 `unparseable`。画面は「案を作れませんでした」と出す。
4. 案と、案が指す既存の品目の今の状態を返す。案はサーバーに保存しない。
5. 確認画面は、クライアントが持つ案を直す。
6. 「n件を反映」で `POST /api/proposals/apply`。`applyProposal` が1つの D1 batch で全部を書くか、何も書かない。

在庫が変わるのは 6 だけ。1〜5 では在庫も買い物リストも変わらない。

## AI の呼び出し

```ts
type AiCall = { system: string; user: string }
type AiReply = { text: string; inputTokens: number; outputTokens: number; model: string }
type AiClient = (call: AiCall) => Promise<AiReply>
```

- `Deps` に `ai: (env: Env) => AiClient` を足す。本番は `OPENAI_API_KEY`（Worker の secret）で Chat Completions を `fetch` で呼ぶ（`response_format: json_object`、出力の上限 2000 トークン）。テストは記録した応答を返す `AiClient` を渡す。
- ステージングの E2E は、`x-e2e-login-secret` が合うときだけ `x-e2e-ai-reply` ヘッダの文字列（base64 の JSON）を応答として使い、OpenAI を呼ばない。本番には `E2E_LOGIN_SECRET` がないので、この道は開かない。
- プロンプトは `src/server/ai/prompt.ts` に置き、評価のスクリプト（`eval/`）も同じものを読む。ADR 0008 のとおり、評価と本番で同じプロンプトを使うため。
- 応答の読み取りは `src/shared/proposal.ts` の `parseProposal`（前後に文があっても、スキーマに合う最初のオブジェクトを取る）。評価の採点も同じ関数を使う。
- 費用は `costMicroYen = round((入力 ÷ 100万 × 0.10 + 出力 ÷ 100万 × 0.50) × 155 × 100万)`。単価と為替は `src/server/ai/model.ts` の定数。

### ai_usage

`migrations/0007_ai_usage.sql`。domain-model.md の `AiUsage` のとおり。`(household_id, created_at)` にインデックス。

`GET /api/ai-usage` は、今月（Asia/Tokyo の月初から）の `{ calls, costMicroYen }` を返す。設定画面に「今月の AI の費用」として出す。

## 案の応答

```ts
// POST /api/proposals/text
type TextProposalRequest = { text: string }            // trim して 1〜500 字
type ProposalResponse = {
	operations: Operation[]                            // src/shared/proposal.ts の形のまま
	items: ProposalItem[]                              // 案が指す既存の品目
}
type ProposalItem = {
	id: ItemId
	name: string
	quantity: number          // 今の個数
	minQuantity: number | null
	usualStoreName: string | null
	onList: boolean           // open なリスト項目があるか
}
```

確認画面は、これで「使い切り（1本 → 0本）」「必需品です。リストにも入れますか？」「買い物リストの『卵』を買ったにします」「ドラッグストアB」を出す。当てはめ直すときの品目の一覧は、既存の `GET /api/inventory` を使う。

## 反映

```ts
// POST /api/proposals/apply
type ApplyProposalRequest = {
	requestId: string                                   // 確認画面を開いたときに作る UUID
	source: 'text'                                      // PR10 で 'voice'、PR11 で 'receipt'
	newItems: { key: string; name: string; categoryId: CategoryId }[]
	operations: ApplyOperation[]                        // 1〜100件
}
type ApplyItemRef = { kind: 'existing'; itemId: ItemId } | { kind: 'new'; key: string }
type ApplyOperation =
	| { kind: 'restock'; item: ApplyItemRef; quantity: number; expiresOn: LocalDate | null }
	| { kind: 'consume'; itemId: ItemId; amount: { quantity: number } | { all: true } }
	| { kind: 'addToList'; item: ApplyItemRef; quantity: number | null }
```

- 新しい品目はリクエストの `newItems` に一度だけ書き、操作は `key` で指す。同じ新しい品目を補充とリスト追加の両方で使える。
- 消費は既存の品目だけ。在庫にない品目は消費できないので、確認画面はそれを「在庫にない品目」として外した状態で出し、当てはめ直せば戻せる。
- 新しい品目と同じ名前の品目が世帯にあれば（前後の空白を除いて一致、アーカイブ済みを除く）、新しく作らずその品目を使う。AI が既存の品目を見落としたときに、同じ名前の品目が2つできないため。

### applyProposal

純粋な計画と、書き込みを分ける。

```ts
// src/server/commands/applyProposal.ts
type Snapshot = { items: Map<ItemId, { lots: LotState[] }>; nameToItemId: Map<string, ItemId> }
type Plan = {
	createItems: { id: ItemId; name: string; categoryId: CategoryId }[]
	restocks: { itemId: ItemId; lotId: LotId; quantity: number; expiresOn: LocalDate | null }[]
	takes: { itemId: ItemId; lotId: LotId; take: number }[]      // allocateConsumption / allocateAll の結果
	listAdds: { itemId: ItemId; quantity: number }[]
}
function planApply(request, snapshot, today): Plan | { kind: 'insufficient_stock'; itemId; available } | { kind: 'itemNotFound' }
```

- 同じ品目の消費が複数あれば1つにまとめる（どれかが `all` なら `all`、でなければ個数の合計）。同じ品目のリスト追加は最初の1件だけ。補充は1件ずつロットにする。
- リスト追加の個数が `null` なら、`listAdds` は `listQuantity`（`src/shared/stock.ts`）で決める。新しい品目は 1。
- 書き込みは1つの batch。順に、新しい品目の INSERT、`stock_event` を1行（`source`、`requestId`）、補充のロット、消費の `UPDATE lot SET remaining = remaining - ?`、イベントの行、補充した品目の open なリスト項目を bought にする UPDATE、リスト追加の INSERT（open があれば何もしない、I7）、最後に個数の SELECT。
- 消費の割り当てを読んでから書くまでに競り負けたら、`consume` と同じく読み直して12回まで試す（ADR 0002）。
- リスト追加だけの反映でも `stock_event` を1行書き、同じ `requestId` を2回送っても1回分になるようにする（I4）。
- 応答は `stockResponseSchema`（品目ごとの今の個数）。エラーは `itemNotFound`（404）、`insufficient_stock`（409、品目と残り）、`conflict`（409）、`duplicate` は ok と同じ形で返す。

## 画面

- どの画面からも開ける入力シート。ホームの入力欄（PR5 で `disabled` にしていたもの）と、画面の右下の ＋ から開く。レシートとマイクのボタンは、PR10 と PR11 まで出さない。
- 確認画面は、補充・消費・リスト追加の区画に分け、新しい品目には「新しい品目」の印とカテゴリの選択を出す。1件ずつ、個数の −／＋、期限の日付、外す、当てはめ直す（品目の一覧か「新しい品目のまま」）ができる。
- 必需品（`minQuantity` がある）の使い切りには「買い物リストにも入れますか？ 入れる」を出し、押すとリスト追加を1件足す。
- 反映が成功したらシートを閉じ、今の画面を読み直す。失敗したら確認画面のまま理由を出す。
