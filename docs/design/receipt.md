# レシートから補充（PR11）

レシートを撮ると補充の案が出て、文章と同じ確認画面で直してから反映する。案から反映までの流れは [proposals.md](proposals.md) と同じで、ここには違うところだけを書く。

## 流れ

1. 入力シートの見出しの横に「レシートで登録」を置く。入力欄の下に置くと iPhone のキーボードに隠れるので、見出しの横にした（2026-12-25 にユーザーの希望で変えた）。押すと `<input type="file" accept="image/*">` を開く。`capture` を付けないので、iPhone が「写真ライブラリ」と「写真を撮る」を選ぶメニューを出す。はじめはアプリでも「写真を撮る」「アルバムから選ぶ」のメニューを出していたが、iPhone のメニューと二重になるので、本番で使ったユーザーの希望でやめた（2026-12-27）。選んだ画像を、ブラウザで長い辺が1600px以下の JPEG（品質 0.85）に縮める（`src/web/receipt/`）。
2. 縮めたバイト列を、そのまま本文にして `POST /api/proposals/receipt`（`content-type: image/jpeg`）。base64 にはしない。
3. Worker は本文を読み、base64 にして AI に渡す。画像は D1 にも R2 にもログにも書かない。応答を返したら画像への参照は残らない。
4. 応答を `parseReceiptProposal` で読み、行を補充の操作に直して返す。`ai_usage` には `kind: 'receipt'` の行を1つ書く。
5. 確認画面は文章と同じ。補充の行のうち、品目が「補充済み」なら印をつける。外すのはユーザーが手でする。
6. 反映は `POST /api/proposals/apply` に `source: 'receipt'` と `purchasedOn` を付けて送る。

## 受け取り

| 条件 | 応答 |
|---|---|
| `content-type` が `image/jpeg` でない、本文が空、先頭が JPEG の印（`FF D8 FF`）でない | 400 `invalid_request` |
| 本文が `MAX_RECEIPT_BYTES`（2 MiB）を超える | 413 `image_too_large` |
| AI の呼び出しが例外、`OPENAI_API_KEY` がない | 502 `ai_unavailable`（`ai_usage` は書かない） |
| 応答がスキーマに合わない、マスタにない既存 ID を指す | 422 `unparseable`（`ai_usage` は書く） |
| 読めた | 200 `ReceiptProposalResponse` |

## AI の呼び出し

```ts
type AiCall = { system: string; user: string; image?: { base64: string; mime: 'image/jpeg' } }
```

- 画像があれば、OpenAI の `user` は `[{ type: 'text' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,…' } }]`。モデルは文章と同じ `gpt-6-luna`（ADR 0008。レシートの評価で変えるならそのとき）。
- プロンプトは `src/server/ai/prompt.ts` の `receiptPrompt(マスタ, 今日)`。評価の `eval/prompts.ts` はそれを再エクスポートする。
- E2E の `x-e2e-ai-reply` は文章と同じに効く。

レシートの応答の形（`src/shared/proposal.ts` の `receiptProposalSchema`）。

```ts
type ReceiptProposal = {
	purchasedOn: LocalDate | null            // レシートに印字された日付
	lines: { receiptName: string; item: ItemRef; quantity: number; expiresOn: LocalDate | null }[]
}
```

`expiresOn` は、印字の日付（なければ今日）を購入日として、文章と同じ決まりで推定させる。評価の採点は品目と個数だけを見る。

## 案の応答

```ts
type ReceiptProposalResponse = ProposalResponse & { purchasedOn: LocalDate | null }
```

- 行はレシートの上から順に、`{ kind: 'restock', item, quantity, expiresOn }` にする。同じ品目の行をまとめない（確認画面で1行ずつ外せるように）。
- `purchasedOn` は今日より後なら読み違いとみなして `null` にする。AI は期限をその日付から数えているので、各行の `expiresOn` を同じ日数だけ前にずらし、今日から数え直す（年を読み違えたとき、期限が1年先になり、その日数を賞味期間として覚えてしまうのを防ぐ）。
- 「補充済み」は、その品目の買い物リストの項目に、今から `BOUGHT_VISIBLE_HOURS`（24時間）以内に `bought` になったものがあるとき。基準は反映する今で、レシートの日付ではない（[ADR 0011](../adr/0011-receipt-bought-mark-and-purchase-date.md)）。確認画面が `GET /api/shopping` から引くので、当てはめ直した行にも出る。文章の案でも同じ。

## 反映

`ApplyProposalRequest` は `source` で分ける。

```ts
type ApplyProposalRequest =
	| { source: 'text'; requestId; newItems; operations }
	| { source: 'receipt'; requestId; newItems; operations; purchasedOn: LocalDate | null }
```

- 補充のロットの `purchasedOn` は、`receipt` なら `purchasedOn ?? 今日`、`text` なら今日。今日より後なら 400 `invalid_request`。
- 日持ちを覚えさせる日数は、そのロットの購入日から期限まで（`shelfLifeBetween(purchasedOn, expiresOn)`）。
- `stock_event.source` は `receipt`。

## 画面

- 入力シートの見出しの横に「レシートで登録」。縮めている間と AI を待つ間は、文章と同じ表示。失敗の文言は、`unparseable` が「レシートを読み取れませんでした。明るい場所で、レシート全体が入るように撮り直してください。」、`image_too_large` と縮められなかったときが「画像を読み込めませんでした。別の写真でお試しください。」。
- 確認画面は、`source: 'receipt'` のとき上に「購入日」の日付の欄を出す（初期値は `purchasedOn`、なければ今日。今日より後は選べない）。
- 「補充済み」の印は、補充の行で、24時間以内にリストで買った品目につける。印の横に「買い物リストで補充済みです。二重に補充しないなら外してください」。自動では外さない。

## CPU 時間（2026-12-22、ステージングで `wrangler tail` の `cpuTime`）

画像は合成した 1200×1600 の JPEG。記録した応答（`x-e2e-ai-reply`）は AI への送信を含まないので、実際の OpenAI 呼び出しも別に測った。

| 道 | 画像 | 回数 | 中央値 | 最大 |
|---|---|---|---|---|
| 記録した応答、JS で base64（最初の実装） | 378 KB / 1.06 MB / 1.97 MB | 8 / 10 / 8 | 19 / 42 / 55ms | 45 / 60 / 95ms |
| 記録した応答、`Buffer` で base64 | 378 KB / 1.06 MB / 1.97 MB | 10 / 10 / 10 | 7 / 8 / 8ms | 11 / 13 / 9ms |
| OpenAI、本文を `JSON.stringify` | 378 KB | 10 | 13ms | 22ms |
| OpenAI、画像を Blob でつなぐ（今の実装） | 378 KB | 10 | 9.5ms | 21ms |
| 参考：文章の案、OpenAI | なし | 3 | 5ms | 5ms |

- base64 は `Buffer`（`nodejs_compat`）にして、画像の大きさによらなくなった。
- 残りの約5ms（文章との差）は、画像を受け取って OpenAI へ送る分（推測）。ブラウザで base64 にして送っても、Worker が OpenAI へ送る量は同じで、送る量は 1.33 倍になるので、計画にあった切り替えはしない。
- 10ms を超える回がある。基準は文章の案と同じく「本番で 1102 が出ないこと」にした（2026-12-25 にユーザーが決めた）。

## 実物のレシートの評価（2026-12-25）

自分のレシート5枚（スーパー2枚、ドラッグストア2枚、コンビニ1枚、計59行）を `gpt-6-luna` で2回。レポートは `eval/reports/2026-12-25-175145.md`（公開しない）。

| 品目の再現率 | 品目の適合率 | 購入日の正解率 | 1枚の費用 | 時間 |
|---|---|---|---|---|
| 98.3%（2回の平均） | 98.3%（2回の平均） | 100%（5枚） | 0.15〜0.38円 | 4行で約12秒、24行で約21秒 |

- 最初の正解では4行が外れた。どれも既存の品目か新しい品目か迷った行で、ユーザーが AI の答えに合わせて直した（「茜美人」は卵、「国産大豆」は豆腐、「大餃子」と「来来亭 背脂しょうゆ」は新しい品目）。直したあとに外れたのは、1回目の「大餃子」を冷凍餃子にした1行だけ。
- 期限と品名を行ごとに返すので出力が長い。24行で 3848 トークン。サーバーの出力の上限が 2000 トークンのままだと途中で切れて 422 になったので（ステージングで確かめた）、画像の呼び出しだけ上限を 8192 トークン、時間切れを60秒にした。文章は 2000 トークン、30秒のまま。
- 月の費用は、週3枚として月13枚 × 0.38円で約5円（多めに見た値）。
