# AI の評価（eval/）

PR7 で作る評価スクリプト。モデル、名寄せ、期限の推定のやり方を、実物のデータの精度と費用で決めるために使う。画面は変えない。結果の表は [D2](../plans/motteru-v1.md) の判断に使う。

案のスキーマは `src/shared/proposal.ts`。PR8 の本番の呼び出しも同じスキーマで AI の応答を解析する。

## 構成

```
src/shared/proposal.ts   案の zod スキーマ（textProposal、receiptProposal）
eval/
  run.ts                 npm run eval の入口。モデルごとに suite を流して、レポートを書く
  score.ts               採点。純粋（node の import なし）。単体テストの対象
  expiry-table.ts        期限の推定 (a)：目安日数の表。純粋
  prompts.ts             文章、レシート、期限のプロンプト
  models.ts              モデルの表（id、会社、単価、画像の可否、料金ページ）と、フォールバックのチェーンの表
  chain.ts               チェーンの結果を、primary と secondary の結果から組み立てる。純粋
  run-types.ts           1回の実行の結果の型（RunResult、CallRecord など）。純粋
  providers.ts           会社ごとの呼び出し（fetch で直接。SDK は使わない）と replay
  dataset.ts             eval/data の読み込み。レシートの画像を読むのはここだけ
  schemas.ts             eval/data の各ファイルの zod スキーマ
  report.ts              レポート（Markdown）を作る
  export-items.ts        自宅の品目を D1 から書き出す
  paths.ts               eval 以下のディレクトリ
  data/
    items.json           品目マスタ（自分の書き出し）。なければ example のデータだけで流す
    items.example.json   例。15品目
    text/*.jsonl         文章のケース。example.jsonl は例
    receipts/<名前>.json レシートの期待。画像は同じ場所に置く（.gitignore）
    expiry.jsonl         期限のケース
  recordings/            replay の応答。<suite>.<ケースの id>.json、replay-strong は .strong.json
  reports/               <日付>-<時分秒>.md（東京の時刻。同じ名前があれば書かない）。example-replay.md は replay で流した例
```

リポジトリは公開なので、本物のデータ（`items.json`、`expiry.jsonl`、`text/` と `receipts/` の example 以外、`reports/` の example 以外）は `.gitignore` に入れてある。レポートは失敗したケースの文を載せるので、これも公開しない。コミットするのは example だけ。

自分の `items.json` があれば自分のデータだけを、なければ（または `--example` を付けたら）example だけを読む。自分のデータと example は1つのレポートに混ぜない。自分のデータがない種類（たとえばレシート）は0件として扱う。

読み込むときに、文例とレシートの期待値が指す既存の品目 ID がすべて品目マスタにあるかを確かめ、なければ止める。自分の `items.json` と example の文例が混ざったときや、品目マスタから消した品目を文例が指しているときに気づくため。

## データの形

品目マスタ `items.json`：

```json
[{ "id": "…", "name": "牛乳", "categoryName": "生鮮食品" }]
```

`kind` を足してもよい。`expiry-table.ts` が名前より先に見る（`dairy`、`egg`、`meat`、`fish`、`vegetable`、`bread`、`seasoning`、`dry`、`household`）。DB に列はないので、書き出したあとに手で足したときだけ効く。

文章のケース `text/*.jsonl`。1行に1件：

```json
{"id":"s01","text":"牛乳2本買った","today":"2026-12-17","expected":{"operations":[{"kind":"restock","item":{"kind":"existing","itemId":"…"},"quantity":2,"expiresOn":"2026-12-24"}]}}
```

`expected` は `textProposal`。品目マスタにない品目は `{"kind":"new","name":"…","categoryName":"…"}` と書く。

レシートのケース `receipts/<名前>.json`：

```json
{ "image": "<名前>.jpg", "today": "2026-12-17", "expected": [{ "receiptName": "牛乳", "item": { "kind": "existing", "itemId": "…" }, "quantity": 1 }] }
```

`receiptName` は採点しない（書かなくてよい）。`today` は省略できる（その日の日付になる）。画像は `.jpg`、`.jpeg`、`.png`、`.heic`。HEIC は会社によって受け付けないので、JPEG に直しておく（macOS なら `sips -s format jpeg in.heic --out out.jpg`）。

期限のケース `expiry.jsonl`。1行に1件：

```json
{"itemName":"牛乳","categoryName":"生鮮食品","purchasedOn":"2026-12-17","expectedExpiresOn":"2026-12-24"}
```

期限のない品目（洗剤など）は `expectedExpiresOn` を `null` にする。

### example と自分のデータ

ファイル名が `example` で始まるものは例。自分のデータ（`text/` に example 以外の `.jsonl`、`receipts/` に example 以外の `.json`、`items.json`、`expiry.jsonl`）があれば、例は使わない。`--example` で例だけに固定できる。例で流したレポートには、数字に意味がないと書く。

## 採点

AI の応答は、まず JSON を取り出して（前置きやコードブロックは読み飛ばす）、zod で解析する。解析に失敗した応答は `unparseable` として、そのケースを全部間違いにする。例外は投げない。

### 操作の正解率（文章）

操作が合っているとは、種類、品目の指し方、個数がすべて合っていること。

- 品目の指し方：両方 `existing` で `itemId` が同じ、または両方 `new`。`new` の名前とカテゴリは比べない。
- 個数：`restock` は `quantity`。`consume` は `{quantity}` なら同じ個数、`{all: true}` なら両方 `all`。`addToList` は `quantity`（`null` どうしも合う）。
- `restock` の `expiresOn` は、ここでは比べない。期限は期限の率で測る。

期待の操作を順に、まだ使っていない最初の同じ予測と組にする（貪欲）。1つのケースの正解率は `合った数 ÷ (期待の数 + 予測の数 − 合った数)`。余計な操作も、足りない操作も、同じように下がる。

全ケースの値は、ケースごとの比の平均ではなく、分子と分母をそれぞれ足してから割る。解析できなかったケースは、合った数 0、分母 `max(期待の数, 1)`。

### 名寄せの top-1 正解率

期待の操作のうち、品目の指し方が合ったものの割合。

- 種類ごとに、期待の操作を、同じ品目を指していてまだ組になっていない予測の操作と組にする。組にできたら正解、できなければ不正解。並び順には左右されない（モデルが順番を入れ替えただけで下がらない）。
- 個数は見ない。既存の品目を `new` にした、`new` を既存にした、別の既存の品目にした、はどれも不正解。
- 分母は期待の操作の数。レシートの行も同じ定義で（種類の区別はない）、D2 の表の名寄せの列には、文章とレシートを合わせた値を出す。

### レシートの再現率と適合率

行の（品目の指し方、個数）が同じものを、操作と同じ貪欲な組にする。再現率 = 合った行 ÷ 期待の行。適合率 = 合った行 ÷ 予測の行。同じ行を2回出すと、適合率だけが下がる。解析できなかったレシートは、再現率 0、適合率 0。

### 期限 ±2日の率

予測の日付と期待の日付が 2日以内（`EXPIRY_TOLERANCE_DAYS`）なら正解。3日ずれたら不正解。`null` は `null` とだけ合う。期限は、文章の呼び出しとは別に、期限だけを聞く呼び出し（(b)）と、目安日数の表（(a)）の両方で測る。

### 応答時間と費用

- p95：成功した呼び出しの時間（ms）を昇順に並べ、`ceil(0.95 × 件数)` 番目（nearest-rank）。20 件に満たなければ、最も遅い1件に近い。
- 1回の費用（USD）= 入力トークン数 ÷ 100万 × 入力単価 + 出力トークン数 ÷ 100万 × 出力単価。トークン数は、応答の usage の値。考える過程のトークンを出力に数えるモデルは、その分が費用に入る。
- 月の費用の見積もり = 文章 300 回 × 文章1回の平均費用 + レシート 13 枚 × レシート1枚の平均費用。文章は1日10回 × 30日、レシートは週3枚 × 52 ÷ 12 週。円への換算は 155 円/USD（仮）。どれも `score.ts` の定数。
- 期限だけを聞く呼び出しは、月の費用に入れない。文章の案が `expiresOn` を含むので、文章の中で (b) をやれば呼び出しは増えない。
- ばらつき：モデルごとに `--runs` 回流し、実行ごとの値の最大と最小の差を出す。

## 流し方

API キーは `eval/.env` に `OPENAI_API_KEY=...` の形で書く（`.gitignore` 済み）。シェルの環境変数に同じ名前があれば、そちらが勝つ。

```sh
npm run eval -- --models replay+replay-strong --example   # 例のデータと recordings で、API なしで通す（チェーンの行も出る）
npm run eval -- --models claude-haiku-5-5,gpt-6-luna --runs 2 --suite text,expiry
npm run eval -- --models gpt-6-luna+gpt-6.1-terra          # luna、terra、luna から terra へのフォールバックの3行
npm run eval                               # API キーのあるモデルすべて
```

| 引数 | 中身 |
|---|---|
| `--models` | `eval/models.ts` の id をコンマで。チェーンの id（`gpt-6-luna+gpt-6.1-terra`）も書けて、その2つのモデルを流してチェーンの行も出す。省略すると replay 以外の全部 |
| `--runs` | モデルごとの実行回数。既定 2 |
| `--suite` | `text`、`receipt`、`expiry`。既定は全部 |
| `--example` | 自分のデータがあっても例を使う |

API キーは環境変数で渡す。キーのないモデルはスキップして、レポートに1行書く。

| 会社 | 環境変数 |
|---|---|
| Anthropic | `ANTHROPIC_API_KEY` |
| OpenAI | `OPENAI_API_KEY` |
| Google | `GEMINI_API_KEY` |

レポートは `eval/reports/<日付>-<時分秒>.md`。D2 の表、ばらつき、レシートの再現率と適合率、期限の (a) と (b) の比較、p95、単価、費用の計算式と前提、間違えたケース（折りたたみ）が入る。

### フォールバックのチェーン

本番では、主のモデルの応答が使えなければ、上位のモデルで1回だけ流し直す。D2 では「主だけ」「上位だけ」「主から上位へのフォールバック」を同じ表で比べる。

チェーンのための API 呼び出しは増やさない。主と上位をそれぞれ `--runs` 回流した結果から、チェーンの結果を組み立てる。

- 組み立て方：suite、ケース、実行の番号 i ごとに、主の i 回目の呼び出しを見る。フォールバックが要るなら、上位の i 回目の呼び出しの応答、採点、失敗を使う。要らなければ主のものを使う。
- 費用、時間、トークン：フォールバックしたときは、主と上位の両方を足す（どちらも払った）。しなかったときは主だけ。時間は、主を待ってから上位を呼ぶ想定の合計。
- 実行ごとの結果（正解率）も同じ組み立てなので、ばらつきの幅はモデルと同じ形で出る。
- フォールバックのトリガー（`score.ts` の `needsFallback`、純粋）：
  - 応答が suite のスキーマに合わない。API の呼び出しが失敗したときも、応答は空文字なので、これに当たる。
  - 文章とレシートで、`existing` の参照のどれかが、品目マスタにない `itemId` を指している。`new` の参照は見ない。期限はスキーマだけ。
  - 中身の正しさ（個数や品目の取り違え）は見ない。本番でも分からないから。
- フォールバック率：チェーンの行の呼び出しのうち、上位に替えた割合。D2 の表に全体の値、「フォールバック」の節に suite ごとの値を出す。
- チェーンは、両方のモデルを流したときだけ出す。片方が流れていなければ（API キーがない、`--models` にない）、レポートにスキップの1行を書く。
- 上位の応答が失敗したときは、チェーンの呼び出しも失敗として数える。そのとき、主に払った費用は平均費用に入らない（成功した呼び出しだけの平均のため）。
- チェーンは `eval/models.ts` の `FALLBACKS` に1行足す。

### モデルと単価を直す

`eval/models.ts` の表を直す。`pricedOn` が日付でない行（`unverified`、`sample`）は、レポートに「未確認の値」と出る。着手の日に料金ページ（`pricingUrl`）を見て、単価と日付を入れる。モデルを足すときは、表に1行足す。会社が増えるときだけ `providers.ts` に関数を足す。

### replay

`replay` は、`eval/recordings/<suite>.<ケースの id>.json` を応答として返す。API なしで、採点からレポートまでを通すために使う。

- ファイル名：文章は `text.<id>`、レシートは `receipt.<ファイル名>`、期限は `expiry.<jsonl の行番号（1から）>`。
- 中身：`{ "text": "<応答の文字列>", "inputTokens": 0, "outputTokens": 0, "ms": 0 }`。
- 例の recordings には、わざと間違えた応答（個数違い、既存と new の取り違え、操作の抜け、レシートの二重の行、期限のずれ）を入れてある。数字に意味はない。`example-replay.md` はその結果。
- `replay-strong` は、`<suite>.<id>.strong.json` を返す、上位のモデル役。チェーンの動きを API なしで確かめるために、`replay` との組（`replay+replay-strong`）を `FALLBACKS` に入れてある。`replay` の recordings には、フォールバックのトリガーに当たる応答を2つ入れてある（`text.example-3`：マスタにない itemId、`expiry.5`：JSON でない文章）。

### 例のレポートを作り直す

```sh
npm run eval -- --models replay+replay-strong --example
mv eval/reports/<日付>-<時分秒>.md eval/reports/example-replay.md
```

## 品目マスタの書き出し

```sh
npx tsx eval/export-items.ts --db <D1 のデータベース名> [--env <環境名>] [--household <世帯 ID>]
```

`wrangler d1 execute <db> --remote --json --command <SELECT>` を呼んで、アーカイブしていない品目を `eval/data/items.json` に書く。読むだけで、書き換えない。データベース名と環境は引数で渡す（コードに本番の名前は入れていない）。世帯が複数あるときは `--household` が要る。

## レシートの画像

画像は `eval/data/receipts/` から読んでメモリで API に送るだけで、レポート、recordings、ログのどれにも書かない（`.gitignore` にも入れてある）。レポートに出るのは、期待の行と、応答の文字列だけ。

## 決めたこと、決めていないこと

- 決めた：採点の定義（上）、D2 の表の形、月の見積もりの前提（仮）、フォールバックのトリガーと費用の数え方（上）。
- 決めていない：D2（どのモデル、どの合格ライン）。結果を見て決めて、ADR に書く。ADR の番号は 0003 が使用済みなので、次は 0008。
- 未確認：`models.ts` の単価とモデル名。

## 決めたこと

モデルの選定は [ADR 0008](../adr/0008-ai-models.md)。文章は `gpt-6-luna` だけで、プロンプトは `eval/prompts.ts` を PR8 でそのまま使う。
