# AI の評価 2026-12-17

- データ：文章 5 件、レシート 1 枚、期限 5 件。品目マスタは `items.example.json`
- 実行：モデルごとに 2 回（suite: text、receipt、expiry）
- **これは example のデータでの実行。精度の数字に意味はない。判断には、自分のデータ（文章50、レシート20、品目マスタ）で流し直した結果を使う。**

## D2 の表

| モデル | 操作の正解率 | 名寄せの正解率 | 期限 ±2日の率 | 1回の費用 | 月の費用の見積もり |
|---|---|---|---|---|---|
| replay | 58.3% | 76.9% | 60.0% | ¥0.025 | ¥8.205 |

- 正解率は、2 回の実行の平均。操作の正解率と名寄せの正解率は文章、期限の率は期限だけを聞いた結果。名寄せの正解率には文章とレシートの両方を入れている。
- 1回の費用は、文章1回あたりの平均（円）。

## 同じモデルで流し直したときのばらつき

| モデル | 実行回数 | 操作の正解率の幅 | 名寄せの正解率の幅 | 期限 ±2日の率の幅 |
|---|---|---|---|---|
| replay | 2 | 0.0 pt | 0.0 pt | 0.0 pt |

幅は、実行ごとの値の最大と最小の差。実行回数が 1 回だと幅は 0 になり、ばらつきは測れていない。

## レシート

| モデル | 品目の再現率 | 品目の適合率 |
|---|---|---|
| replay | 66.7% | 66.7% |

再現率は、期待の行のうち（品目の指し方、個数）が合った割合。適合率は、答えの行のうち合った割合。

## 期限の推定：目安日数の表（a）と AI に聞く（b）

| やり方 | ±2日の率 | 1回の費用 |
|---|---|---|
| (a) 目安日数の表（AI なし） | 80.0% | ¥0.000 |
| (b) replay | 60.0% | ¥0.004 |

期限のケースは 5 件。(b) の費用は、期限だけを聞く1回の呼び出し。文章の案は expiresOn を含むので、文章の呼び出しの中で (b) をやるなら追加の呼び出しはいらない。

## 応答時間（p95）

| モデル | 文章 | レシート | 期限 |
|---|---|---|---|
| replay | 1.24 秒 | 2.90 秒 | 0.70 秒 |

p95 は、成功した呼び出しの時間を小さい順に並べた 95% の位置（nearest-rank）。呼び出しが 20 回に満たないと、最も遅い1回に近い値になる。

## モデルと単価

| モデル | 会社 | API のモデル名 | 入力 USD/100万トークン | 出力 USD/100万トークン | 単価を確かめた日 | 料金ページ |
|---|---|---|---|---|---|---|
| replay | replay | replay | 0.1 | 0.5 | sample（未確認の値） | https://platform.claude.com/docs/en/about-claude/pricing |

## 費用の計算

- 1回の費用（USD）= 入力トークン数 ÷ 100万 × 入力単価 + 出力トークン数 ÷ 100万 × 出力単価。トークン数は、API の応答の usage の値をそのまま使う（考える過程のトークンを含むモデルは、その分も出力に入る）。
- 円 = USD × 155。**155 円/USD は仮の為替レート**（`eval/score.ts` の `JPY_PER_USD`）。
- 月の費用 = 文章 300 回 × 文章1回の平均費用 + レシート 13 枚 × レシート1枚の平均費用。
- 前提（仮）：文章は1日 10 回 × 30 日 = 300 回。レシートは週 3 枚 × 52 ÷ 12 週 = 13 枚。
- 期限だけを聞く呼び出しと、確認画面での直し、リトライは月の費用に入れていない。

## 間違えたケース

<details><summary>(a) 目安日数の表：1 件</summary>

- expiry/4
  - 期待：`ヨーグルト（生鮮食品）購入 2026-12-17 → 2026-12-27`
  - 実際：`2026-12-24`

</details>

<details><summary>replay 実行 1：6 件</summary>

- text/example-2
  - 期待：`restock example-natto x3`
  - 実際：`{"operations": [{"kind": "restock", "item": {"kind": "existing", "itemId": "example-natto"}, "quantity": 2, "expiresOn": "2026-12-27"}]}`
- text/example-3
  - 期待：`addToList new:ティッシュ`
  - 実際：`{"operations": [{"kind": "addToList", "item": {"kind": "existing", "itemId": "example-shampoo"}, "quantity": null}]}`
- text/example-4
  - 期待：`consume example-tofu x1 / consume example-bread x2`
  - 実際：`{"operations": [{"kind": "consume", "item": {"kind": "existing", "itemId": "example-tofu"}, "amount": {"quantity": 1}}]}`
- receipt/example
  - 期待：`example-milk x1 / example-egg x1 / new:ブロッコリー x2`
  - 実際：`{"lines": [{"receiptName": "おいしい牛乳 1000ml", "item": {"kind": "existing", "itemId": "example-milk"}, "quantity": 1}, {"receiptName": "おいしい牛乳 1000ml", "item": {"kind": "existing", "itemId": "example-milk"}, "quantity": 1}, {"receiptName": "卵 Lサイズ 10個", "item": {"kind": "existing", "itemId": "example-egg"}, "quantity": 1}]}`
- expiry/2
  - 期待：`卵（生鮮食品）購入 2026-12-17 → 2026-12-31`
  - 実際：`{"expiresOn": "2026-12-28"}`
- expiry/5
  - 期待：`醤油（調味料）購入 2026-12-17 → 2027-06-15`
  - 実際：`{"expiresOn": "2027-06-29"}`

</details>

<details><summary>replay 実行 2：6 件</summary>

- text/example-2
  - 期待：`restock example-natto x3`
  - 実際：`{"operations": [{"kind": "restock", "item": {"kind": "existing", "itemId": "example-natto"}, "quantity": 2, "expiresOn": "2026-12-27"}]}`
- text/example-3
  - 期待：`addToList new:ティッシュ`
  - 実際：`{"operations": [{"kind": "addToList", "item": {"kind": "existing", "itemId": "example-shampoo"}, "quantity": null}]}`
- text/example-4
  - 期待：`consume example-tofu x1 / consume example-bread x2`
  - 実際：`{"operations": [{"kind": "consume", "item": {"kind": "existing", "itemId": "example-tofu"}, "amount": {"quantity": 1}}]}`
- receipt/example
  - 期待：`example-milk x1 / example-egg x1 / new:ブロッコリー x2`
  - 実際：`{"lines": [{"receiptName": "おいしい牛乳 1000ml", "item": {"kind": "existing", "itemId": "example-milk"}, "quantity": 1}, {"receiptName": "おいしい牛乳 1000ml", "item": {"kind": "existing", "itemId": "example-milk"}, "quantity": 1}, {"receiptName": "卵 Lサイズ 10個", "item": {"kind": "existing", "itemId": "example-egg"}, "quantity": 1}]}`
- expiry/2
  - 期待：`卵（生鮮食品）購入 2026-12-17 → 2026-12-31`
  - 実際：`{"expiresOn": "2026-12-28"}`
- expiry/5
  - 期待：`醤油（調味料）購入 2026-12-17 → 2027-06-15`
  - 実際：`{"expiresOn": "2027-06-29"}`

</details>
