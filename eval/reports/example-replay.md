# AI の評価 2026-12-17

- データ：文章 5 件、レシート 1 枚、期限 5 件。品目マスタは `items.example.json`
- 実行：モデルごとに 2 回（suite: text、receipt、expiry）
- **これは example のデータでの実行。精度の数字に意味はない。判断には、自分のデータ（文章50、レシート20、品目マスタ）で流し直した結果を使う。**

## D2 の表

| モデル | 操作の正解率 | 名寄せの正解率 | 期限 ±2日の率 | 1回の費用 | 月の費用の見積もり | フォールバック率 |
|---|---|---|---|---|---|---|
| replay | 58.3% | 76.9% | 60.0% | ¥0.025 | ¥8.205 | — |
| replay-strong | 100.0% | 100.0% | 80.0% | ¥0.263 | ¥86 | — |
| replay → replay-strong（フォールバック） | 72.7% | 84.6% | 80.0% | ¥0.070 | ¥22 | 18.2% |

- 正解率は、2 回の実行の平均。操作の正解率と名寄せの正解率は文章、期限の率は期限だけを聞いた結果。名寄せの正解率には文章とレシートの両方を入れている。
- 1回の費用は、文章1回あたりの平均（円）。
- フォールバック率は、チェーンの行だけ。primary の応答が使えず secondary に替えた呼び出しの割合（文章、レシート、期限の全部）。チェーンの費用には、替えた呼び出しの primary と secondary の両方を入れてある。

## 同じモデルで流し直したときのばらつき

| モデル | 実行回数 | 操作の正解率の幅 | 名寄せの正解率の幅 | 期限 ±2日の率の幅 |
|---|---|---|---|---|
| replay | 2 | 0.0 pt | 0.0 pt | 0.0 pt |
| replay-strong | 2 | 0.0 pt | 0.0 pt | 0.0 pt |
| replay → replay-strong（フォールバック） | 2 | 0.0 pt | 0.0 pt | 0.0 pt |

幅は、実行ごとの値の最大と最小の差。実行回数が 1 回だと幅は 0 になり、ばらつきは測れていない。

## レシート

| モデル | 品目の再現率 | 品目の適合率 |
|---|---|---|
| replay | 66.7% | 66.7% |
| replay-strong | 100.0% | 100.0% |
| replay → replay-strong（フォールバック） | 66.7% | 66.7% |

再現率は、期待の行のうち（品目の指し方、個数）が合った割合。適合率は、答えの行のうち合った割合。

## 期限の推定：目安日数の表（a）と AI に聞く（b）

| やり方 | ±2日の率 | 1回の費用 |
|---|---|---|
| (a) 目安日数の表（AI なし） | 80.0% | ¥0.000 |
| (b) replay | 60.0% | ¥0.004 |
| (b) replay-strong | 80.0% | ¥0.043 |
| (b) replay → replay-strong（フォールバック） | 80.0% | ¥0.013 |

期限のケースは 5 件。(b) の費用は、期限だけを聞く1回の呼び出し。文章の案は expiresOn を含むので、文章の呼び出しの中で (b) をやるなら追加の呼び出しはいらない。

## 応答時間（p95）

| モデル | 文章 | レシート | 期限 |
|---|---|---|---|
| replay | 1.24 秒 | 2.90 秒 | 0.70 秒 |
| replay-strong | 2.10 秒 | 4.80 秒 | 1.10 秒 |
| replay → replay-strong（フォールバック） | 2.14 秒 | 2.90 秒 | 1.80 秒 |

p95 は、成功した呼び出しの時間を小さい順に並べた 95% の位置（nearest-rank）。呼び出しが 20 回に満たないと、最も遅い1回に近い値になる。

## フォールバック

| チェーン | 文章 | レシート | 期限 | 全体 |
|---|---|---|---|---|
| replay → replay-strong（フォールバック） | 20.0% | 0.0% | 20.0% | 18.2% |

割合は、primary の呼び出しのうち secondary に替えた分。替える条件は、応答が（呼び出しの失敗を含めて）スキーマに合わない、または文章とレシートで既存の品目の itemId が品目マスタにない（new は見ない）。
チェーンの結果は、primary と secondary を同じ回数ずつ流した結果から組み立てた。追加の API 呼び出しはしていない。替えた呼び出しは、同じ回の secondary の応答と採点を使い、費用、時間、トークンは primary と secondary を足す。

## モデルと単価

| モデル | 会社 | API のモデル名 | 入力 USD/100万トークン | 出力 USD/100万トークン | 単価を確かめた日 | 料金ページ |
|---|---|---|---|---|---|---|
| replay | replay | replay | 0.1 | 0.5 | sample（未確認の値） | https://platform.claude.com/docs/en/about-claude/pricing |
| replay-strong | replay | replay-strong | 1 | 5 | sample（未確認の値） | https://platform.claude.com/docs/en/about-claude/pricing |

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
  - 実際：`{"operations": [{"kind": "addToList", "item": {"kind": "existing", "itemId": "example-tissue"}, "quantity": null}]}`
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
  - 実際：`醤油の賞味期限は、開封前なら約半年後です。`

</details>

<details><summary>replay 実行 2：6 件</summary>

- text/example-2
  - 期待：`restock example-natto x3`
  - 実際：`{"operations": [{"kind": "restock", "item": {"kind": "existing", "itemId": "example-natto"}, "quantity": 2, "expiresOn": "2026-12-27"}]}`
- text/example-3
  - 期待：`addToList new:ティッシュ`
  - 実際：`{"operations": [{"kind": "addToList", "item": {"kind": "existing", "itemId": "example-tissue"}, "quantity": null}]}`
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
  - 実際：`醤油の賞味期限は、開封前なら約半年後です。`

</details>

<details><summary>replay-strong 実行 1：1 件</summary>

- expiry/4
  - 期待：`ヨーグルト（生鮮食品）購入 2026-12-17 → 2026-12-27`
  - 実際：`{"expiresOn": "2026-12-31"}`

</details>

<details><summary>replay-strong 実行 2：1 件</summary>

- expiry/4
  - 期待：`ヨーグルト（生鮮食品）購入 2026-12-17 → 2026-12-27`
  - 実際：`{"expiresOn": "2026-12-31"}`

</details>

<details><summary>replay → replay-strong（フォールバック） 実行 1：4 件</summary>

- text/example-2
  - 期待：`restock example-natto x3`
  - 実際：`{"operations": [{"kind": "restock", "item": {"kind": "existing", "itemId": "example-natto"}, "quantity": 2, "expiresOn": "2026-12-27"}]}`
- text/example-4
  - 期待：`consume example-tofu x1 / consume example-bread x2`
  - 実際：`{"operations": [{"kind": "consume", "item": {"kind": "existing", "itemId": "example-tofu"}, "amount": {"quantity": 1}}]}`
- receipt/example
  - 期待：`example-milk x1 / example-egg x1 / new:ブロッコリー x2`
  - 実際：`{"lines": [{"receiptName": "おいしい牛乳 1000ml", "item": {"kind": "existing", "itemId": "example-milk"}, "quantity": 1}, {"receiptName": "おいしい牛乳 1000ml", "item": {"kind": "existing", "itemId": "example-milk"}, "quantity": 1}, {"receiptName": "卵 Lサイズ 10個", "item": {"kind": "existing", "itemId": "example-egg"}, "quantity": 1}]}`
- expiry/2
  - 期待：`卵（生鮮食品）購入 2026-12-17 → 2026-12-31`
  - 実際：`{"expiresOn": "2026-12-28"}`

</details>

<details><summary>replay → replay-strong（フォールバック） 実行 2：4 件</summary>

- text/example-2
  - 期待：`restock example-natto x3`
  - 実際：`{"operations": [{"kind": "restock", "item": {"kind": "existing", "itemId": "example-natto"}, "quantity": 2, "expiresOn": "2026-12-27"}]}`
- text/example-4
  - 期待：`consume example-tofu x1 / consume example-bread x2`
  - 実際：`{"operations": [{"kind": "consume", "item": {"kind": "existing", "itemId": "example-tofu"}, "amount": {"quantity": 1}}]}`
- receipt/example
  - 期待：`example-milk x1 / example-egg x1 / new:ブロッコリー x2`
  - 実際：`{"lines": [{"receiptName": "おいしい牛乳 1000ml", "item": {"kind": "existing", "itemId": "example-milk"}, "quantity": 1}, {"receiptName": "おいしい牛乳 1000ml", "item": {"kind": "existing", "itemId": "example-milk"}, "quantity": 1}, {"receiptName": "卵 Lサイズ 10個", "item": {"kind": "existing", "itemId": "example-egg"}, "quantity": 1}]}`
- expiry/2
  - 期待：`卵（生鮮食品）購入 2026-12-17 → 2026-12-31`
  - 実際：`{"expiresOn": "2026-12-28"}`

</details>
