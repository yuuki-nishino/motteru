# 文章入力の案と反映（PR8）

文章から AI が案を作り、確認画面で直してから反映するまでの、データの形とサーバーの流れを書く。型とコマンドの全体は [domain-model.md](domain-model.md)、モデルの選定は [ADR 0008](../adr/0008-ai-models.md)、評価のスクリプトは [ai-eval.md](ai-eval.md) にある。

## 流れ

1. 入力シート（「AIで更新」）で文章を書くか話し、「AIに伝える」で `POST /api/proposals/text` を呼ぶ。
2. サーバーは世帯の品目マスタを読み、プロンプトを作って `gpt-6-luna` を呼ぶ。呼んだら成否にかかわらず `ai_usage` に1行書く。文章は保存しない。
3. 応答を `parseProposal` で読む。形が合わない、または品目マスタにない品目 ID を指していたら 422 `unparseable`。画面は「読み取れませんでした」と出す。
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
}
```

確認画面は、これで「使い切り（1本 → 0本）」「必需品です。リストにも入れますか？」「ドラッグストアB」を出す。当てはめ直すときの品目の一覧は、既存の `GET /api/inventory` を使う。

リストの印（「買い物リストの『卵』を買ったにします」と「補充済み」）は、案ではなく `GET /api/shopping` から引く。当てはめ直しで案が指していない品目を選んでも印が出るように（PR11 のレビューで見つかった。それまでは `ProposalItem.onList` を使っていて、当てはめ直すと印が消えていた）。

## 反映

```ts
// POST /api/proposals/apply
type ApplyProposalRequest = {
	requestId: string                                   // 確認画面を開いたときに作る UUID
	source: 'text'                                      // 音声で入れた文字も 'text'（入力欄で直して送るので、文章と区別しない）。PR11 で 'receipt'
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
type Snapshot = {
	items: Map<ItemId, { minQuantity: number | null; lots: LotState[] }>   // 案が指す品目と、新しい品目と同じ名前の品目
	nameToItemId: Map<string, ItemId>
	categoryIds: Set<CategoryId>                                           // 新しい品目のカテゴリのうち、世帯にあるもの
}
type Plan = {
	createItems: { id: ItemId; name: string; categoryId: CategoryId }[]
	restocks: { itemId: ItemId; lotId: LotId; quantity: number; consumed: number; expiresOn: LocalDate | null; purchasedOn: LocalDate }[]   // consumed: 同じ反映の後ろの消費がこのロットから使う個数
	takes: { itemId: ItemId; lotId: LotId; take: number }[]      // 反映前からあるロットから使う個数。1ロット1件
	shelfLives: { itemId: ItemId; days: number }[]               // 期限つきの補充を覚えさせる。品目ごとに、書かれた順で最後のもの
	listAdds: { itemId: ItemId; quantity: number }[]
	itemIds: ItemId[]                                            // 操作が指した品目。応答の個数はこの順
}
function planApply(request, snapshot, today, at): Plan | { kind: 'insufficient_stock'; itemId; available } | { kind: 'itemNotFound' }
```

- 操作は書かれた順に、品目ごとのロットの一覧の上で進める。一覧は、反映前の開いたロットと、先の補充が作るロット（先に採番した `LotId`、`createdAt` は反映の時刻）。補充は一覧にロットを足し、消費は一覧のその時点の状態に `allocateConsumption` / `allocateAll` をかけて、使った分を一覧から引く。「トマト3個買って、1個使った」（在庫 0）は 2 個になり、「バターを使い切ったので買ってきた」（在庫 1）は 1 個になる。順序を並べ替えたり、補充を先にまとめたりはしない。
- 同じロットから複数回使った分は1つにまとめる。反映前のロットなら `takes` の1件（`UPDATE` も行も1つ）。この反映で補充したロットなら、`restocks` の `consumed` に足す。そのロットは残り `quantity - consumed` で INSERT し、イベントの行は差し引いた `quantity - consumed` の1行（`restock`）にして、全部使ったなら行を書かない。`stock_event_line` の主キーが `(event_id, lot_id)` で、同じロットに補充の行と消費の行を並べられないため。品目ごとの `sum(delta) = sum(remaining)`（I3）は、行もロットも差し引き後の数で揃う。
- 同じ品目のリスト追加は最初の1件だけ。補充は1件ずつロットにする。
- `insufficient_stock` の `available` は、その消費の時点（それまでの補充と消費を済ませたあと）の個数。
- リスト追加の個数が `null` なら、`listAdds` は `listQuantity`（`src/shared/stock.ts`）で決める。新しい品目は 1。
- 書き込みは1つの batch。順に、新しい品目の INSERT、`stock_event` を1行（`source`、`requestId`）、補充のロット、消費の `UPDATE lot SET remaining = remaining - ?`、イベントの行、期限つきの補充を覚えさせる `UPDATE item SET shelf_life_days`（品目ごとに1つ。[期限の初期値](#期限の初期値)）、補充した品目の open なリスト項目を bought にする UPDATE、リスト追加の INSERT（open があれば何もしない、I7）、最後に個数の SELECT。
- 消費の割り当てを読んでから書くまでに競り負けたら、`consume` と同じく読み直して12回まで試す（ADR 0002）。
- リスト追加だけの反映でも `stock_event` を1行書き、同じ `requestId` を2回送っても1回分になるようにする（I4）。
- 応答は `stockResponseSchema`（品目ごとの今の個数）。エラーは `itemNotFound`（404）、`insufficient_stock`（409、品目と残り）、`conflict`（409）、`duplicate` は ok と同じ形で返す。

## 期限の初期値

買い物リストの「買った」のシートは、期限の初期値を `GET /api/items/:id/expiry-estimate` で得る。レスポンスは `{ expiresOn: LocalDate | null, source: 'learned' | 'ai' | 'none' }`。

```ts
type ShelfLife = { kind: 'unknown' } | { kind: 'none' } | { kind: 'days'; days: number }   // item.shelf_life_days の読み方。domain-model.md
```

| 品目の日持ち | 返すもの | AI |
|---|---|---|
| `days` | `{ expiresOn: 今日 + days, source: 'learned' }` | 呼ばない |
| `none` | `{ expiresOn: null, source: 'learned' }` | 呼ばない |
| `unknown` | AI の答えが日付なら `{ expiresOn, source: 'ai' }`、`null` なら `{ expiresOn: null, source: 'ai' }` | 1回呼ぶ。答えを品目に覚えさせる（日付なら今日からの日数、`null` なら「期限なし」） |

- 覚えさせるのは、期限つきの補充（手入力、買い物リストのチェック、反映）と、この AI の答え。人が期限を空にした補充では変えない。列とルールは [domain-model.md](domain-model.md) の「日持ちの学習」。
- プロンプトは `src/server/ai/prompt.ts` の `expiryPrompt(品目名, カテゴリ名, 今日)`（評価の `eval/` も同じものを読む）。呼んだら `ai_usage` に `kind: 'expiry'` の行を1つ書く。
- シートは空欄のままにするだけで済むので、AI の失敗では 4xx/5xx にしない。答えが読めない（JSON でない、日付でない、今日より前、今日から3650日より後）ときは何も覚えず `{ expiresOn: null, source: 'none' }` を 200 で返す（呼びが返っているので `ai_usage` は書く）。AI の呼び出しが例外で終わる、または `OPENAI_API_KEY` がないときも同じ 200 で、`ai_usage` は書かない。
- シート（`ShoppingCheck.tsx`）は、開いたときに1回だけ取る。取っている間は日付の欄に「期限を推定中…」を出し、欄は入力できる。人が日付を入れていたら上書きしない（入れたあとに空にしたときも）。入った値には、`source` が `ai` なら「AI推定」、`learned` なら「前回から」を付け、人が直したら外す。

## 画面

- どの画面からも開ける入力シート。ホームの入力欄（PR5 で `disabled` にしていたもの）と、画面の右下の ＋ から開く。マイクのボタンは PR10、「レシートで登録」は PR11（[receipt.md](receipt.md)）で足した。
- 確認画面は、補充・消費・リスト追加の区画に分け、新しい品目には「新しい品目」の印とカテゴリの選択を出す。1件ずつ、個数の −／＋、期限の日付、外す、当てはめ直す（品目の一覧か「新しい品目のまま」）ができる。
- 必需品（`minQuantity` がある）の使い切りには「買い物リストにも入れますか？ 入れる」を出し、押すとリスト追加を1件足す。
- 反映が成功したらシートを閉じ、今の画面を読み直す。失敗したら確認画面のまま理由を出す。

## 実装で決めたこと（PR8）

設計に書いていなかったことを、実装のときに決めた。

- `POST /api/proposals/text` は、AI の呼び出しが返ったら `ai_usage` に1行書いてから応答を読む。応答が案の形でなくても書く。呼び出しが例外で終われば何も書かず、502 `{ error: 'ai_unavailable' }` を返す。`OPENAI_API_KEY` がないときも同じ 502。
- 応答を読んで、品目マスタ（世帯のアーカイブされていない品目）にない `existing` の ID があれば、別の世帯の ID でも 422 `unparseable`。品目の状態（個数、最低数、いつもの店、リストの有無）は、案が指す品目だけを1回のクエリで読む。
- `x-e2e-ai-reply` は、秘密が合うときだけ使う。`ai_usage` には `model = 'e2e-replay'`、トークンと費用 0 の行を書く。base64 でない、または UTF-8 でないときは 400。
- 新しい品目の単位は `個`（`NEW_ITEM_UNIT`）。カテゴリは `newItems` で指定されたもの。単位と最低数、いつもの店は、反映のあとに品目の編集で直す。
- 操作が指さない `newItems` の品目は作らない。同じ名前の新しい品目が複数あれば、最初の1つだけ作って、残りはそれを使う。
- 新しい品目のカテゴリが世帯になければ、404 `itemNotFound`（`stockErrorSchema` にカテゴリの項目がないため。契約は変えていない）。
- 消費は、書かれた順のその時点の在庫を見る。同じ反映で先に補充した個数も使える。補充より前に書かれた消費は、補充の分を使えない（在庫が足りなければ `insufficient_stock`）。確認画面は、AI が返した順のまま `operations` を送り（行の順は変えない）、「入れる」で足したリスト追加の行だけが最後に付く。
- リスト追加の個数が `null` のとき、`listQuantity` に渡す個数は反映後の個数（反映前 − 消費 + 補充）。使い切った必需品なら最低数がそのまま入る。上限は 999。
- 同じ `requestId` の再送は、イベントがあるかどうかを最初の読み取りと同じ batch で確かめ、あれば何も書かずに今の個数を返す（`duplicate`）。同時に同じ `requestId` が来て一意制約に負けたときも同じ。再送の応答は、操作が指した品目（新しい品目は名前で引く）の今の個数。
- `GET /api/ai-usage` は世帯ごとに、月初（Asia/Tokyo）以降の `kind` を問わない合計。期限の推定（`expiry`）の呼び出しも入る。

## レシートで変わったこと（PR11）

- 文章とレシートは `src/server/ai/propose.ts` の `propose` を共有する。マスタを読む、AI を呼ぶ、`ai_usage` を書く、応答を読む、マスタにない既存 ID を断る、案が指す品目を読む、までが同じ。違いは `kind`、プロンプト、応答の読み方、案が指す品目の取り出し方。
- 確認画面は `GET /api/inventory` と `GET /api/shopping` を並べて読む。`open` の項目がある品目は「リストにある」、`bought` の項目（`GET /api/shopping` は `BOUGHT_VISIBLE_HOURS` 以内のものだけ返す）がある品目は「補充済み」。
- 反映は、補充のロットの購入日を `planApply` の中で決める（`receipt` なら `purchasedOn ?? 今日`、`text` なら今日）。今日より後の `purchasedOn` は、ルートが 400 `invalid_request` にする。
- 詳しくは [receipt.md](receipt.md)。
