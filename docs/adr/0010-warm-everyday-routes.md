# 0010. ふだんのルートの初回コストも、起動時に払っておく

- 状態：採用
- 日付：2026-12-17

## 決めたこと

- ADR 0003 の `warm()` を、ログインのコールバックだけでなく、`GET /api/me`、`GET /api/home`、`GET /api/inventory`、`GET /api/shopping`、`POST /api/proposals/text`、`POST /api/proposals/apply` が最初に通るコードまで広げる。
- `warm()` は、ルートが呼ぶ関数を本物のまま、スタブの D1 と決まったデータで通す。通すのは `findPrincipal`、`getHome`、`getInventory`、`getShopping`、`proposeText`（`loadMaster`、`textPrompt`、`parseProposal`、`loadProposalItems`、`recordAiUsage`）、`applyProposal`（`planApply` と全部の書き込みの組み立て）と、リクエストとレスポンスの zod スキーマ。スタブは `src/server/warmupDb.ts`。クエリの文字列で返す行を選び、知らないクエリには空の結果を返す。ステージングでは本物と同じく行数メーター（`meterD1`）も通す。
- アプリ（`createApp`）をグローバルスコープで組み立てる。`src/server/index.ts` は `cloudflare:workers` の `env` を使い、同じアプリを `warm()` と `fetch` で共有する。ルーターの構築と最初の `match` が起動時に済む。
- `proposeText` と `applyProposal` に ID を作る口（`IdFactory`、`src/shared/ids.ts`）を引数で渡せるようにした。既定は今までの `crypto.randomUUID()`。
- ウォームアップのテストは、すべてのステップが投げずに終わることと、書き込みのクエリまで届いていることを確かめる（ステップが失敗を飲み込まないよう、集めて最後に `AggregateError` を投げる。`index.ts` が `console.warn` で出す）。

## 理由

本番の `wrangler tail` で、新しい isolate の最初のリクエストが 10ms を超えていた。`POST /api/proposals/text` が26ms（次は12〜14ms）、`GET /api/home` が13ms、`GET /api/me` が14ms（次は5ms）、`GET /api/inventory` が10ms（次は4ms）。温まった呼び出しはずっと安いので、リクエストの中で初めて通るコードのコスト（遅延コンパイル、drizzle のクエリ組み立て、zod スキーマの構築、Hono のルーターの構築）が大きい。ADR 0003 と同じ考え方で、このコストをグローバルスコープに移す。

## 測り方

`scripts/cold-cpu.ts`（`npm run cold-cpu`）。ステージングで、同じビルドを `wrangler deploy` し直して新しい isolate にし、固定の順で API を呼んで、`wrangler tail --format json` の `cpuTime` を読む。

- 世帯は70品目、ロット139、買い物リスト12件。テスト用ユーザー1人（`E2E_LOGIN_SECRET` でログイン）の固定の世帯を使い回す。
- 順番は `me`、`home`、`inventory`、`shopping`、`proposals/text`（`x-e2e-ai-reply` で5操作の応答を渡し、OpenAI は呼ばない）、`proposals/apply`（同じ5操作）。各ルートを2回ずつ呼ぶ。1回目が cold（その isolate でそのルートを初めて呼ぶ）、2回目が warm。
- リクエストごとに `?cc=<id>` を付け、tail のイベントと突き合わせる。tail の `scriptVersion` が今デプロイした版と違うリクエスト（古い版の isolate が受けた）があるラウンドは捨てて、やり直す。デプロイのあとは30秒待つ。待っても古い版が受けることがあった。
- ラウンド数は8（baseline は2回、after は1回やり直した）。tail のイベントは、使った96リクエストすべてで取れた（カバレッジ 96/96）。エラー応答は0。`cpuTime` は整数のミリ秒。

## 測った結果

ステージング、各8ラウンド。中央値 / 最大（ms）。n は cold と warm それぞれ8。

| ルート | cold の前 | cold の後 | warm の前 | warm の後 |
|---|---|---|---|---|
| GET /api/me | 8 / 13 | 4 / 9 | 2 / 4 | 2 / 4 |
| GET /api/home | 12.5 / 18 | 4.5 / 12 | 6 / 12 | 5 / 8 |
| GET /api/inventory | 5.5 / 11 | 7 / 17 | 6.5 / 16 | 3.5 / 7 |
| GET /api/shopping | 8.5 / 11 | 4 / 9 | 5.5 / 11 | 3.5 / 6 |
| POST /api/proposals/text | 14.5 / 22 | 6.5 / 14 | 7.5 / 13 | 7 / 15 |
| POST /api/proposals/apply | 13 / 22 | 9 / 13 | 7 / 19 | 8 / 12 |

- 10ms を超えた回数は、全96回のうち31回から10回に、cold の48回のうち22回から6回に減った。最大は22msから17ms。6ルートの cold の合計（ラウンドごとの中央値）は56.5msから33ms。
- 前後の cold の差を順位和検定（両側）で見ると、home、shopping、text は p=0.01、me は p=0.05、apply は p=0.07。`inventory` は改善していない（5.5 → 7、p=0.19、差があるとは言えない）。
- 同じコードに近い版を別に2回流した（`warm()` のスタブの行を3行にした版と、70行にした版）。cold の中央値は、me 3.5 と 3、home 4.5 と 4.5、inventory 9 と 9.5、shopping 3 と 4、text 7 と 8.5、apply 5 と 7。行数を増やしても変わらないので、行数が少ないほうを採った。ラウンド数が少なく、`apply` と `text` の cold は実行ごとに 5〜9ms と 6.5〜8.5ms の幅がある。
- `wrangler deploy` が出す Worker Startup Time は、前が36ms（1回）、後が中央値51ms（最大97ms、9回）。
- ローカルの workerd（V8 のプロファイラ、5回、Mac）でも、home の最初の呼び出しが約11msから約3.5msに下がった。

### 説明できていないこと

- `inventory` の cold は、前後で同じか少し悪い（5.5 → 7、warm は 6.5 → 3.5）。warm との差が6msほど残る。home と入れ替えて呼ぶと（`--order 0,2,1,3,4,5`、6ラウンド）、inventory は2番目でも7、home は3番目で6だった。最初の D1 のバッチを呼ぶ順番のせいではなく、inventory 自体に残りがある。ローカルのプロファイルでは、前も後も inventory の cold と warm の差が1ms 以内で、再現しなかった。D1 バインディングが返す70行の変換（`toArrayOfObjects` は `cloudflare-internal`）が候補。グローバルスコープから I/O のない形で通せないので、確かめられていない。
- `text` と `apply` の cold が 10ms を超える回が残る（cold の8回のうち text 2回、apply 2回。home と inventory も1回ずつ）。warm にも 15ms の外れ値があるので、GC などの揺れも混じっていると思う（推測）。
- tail の `cpuTime` に、起動時の CPU 時間が数えられていないことは直接は確かめていない。ただ、起動時間が36msから51msに増えたのに、新しい isolate の最初の `me` は 8ms から 4ms に下がったので、数えられていないことと矛盾しない。

## 温められないもの

- D1 バインディングの最初の呼び出し。スタブの D1 では通らない（ADR 0003）。
- グローバルスコープでは、`Response` と本文つきの `Request` を作れない（`Disallowed operation called within global scope`、ローカルの workerd で確かめた）。乱数も作れない（非同期のあとでも同じ）。そのため、ウォームアップは Hono の `fetch` を通せない。ルートが呼ぶ関数と、スキーマと、ルーターの `match` を直接通す。ハンドラの `c.json` と、Cookie の読み取りは通っていない。
- 本番の文章の案は OpenAI を `fetch` する（`openaiClient`）。ウォームアップは応答を返すスタブを渡すので、`fetch` と応答のスキーマ（`responseSchema`）は通らない。測定も `x-e2e-ai-reply` で OpenAI を呼ばないので、この分は測っていない。
- ステージングは `EXPOSE_D1_ROWS` のメーター（`meterD1`、`Proxy`）が加わる。本番にはない。ウォームアップでは、ステージングだけメーターも通す。

## 選ばなかった案

- Hono の `fetch` を通して、ハンドラまで温める。上の制約で動かない（ローカルの workerd で確かめた）。
- `warm()` で、スタブの行を増やしたり、同じ呼び出しを何度も繰り返して JIT を上げる。行を70行にしても結果は変わらなかった。
- `inventory` だけ別の対策を入れる。原因を絞れておらず、本番の `GET /api/inventory` は10msの前後で、受け入れの条件（エラー 1102 が出ない）から見て優先度が低い。

## 限界

- 数字の正は `wrangler tail`。本番で `wrangler tail` を見て、10msを超える最初のリクエストが続くようなら見直す。
- ステージングの数字は、本番の isolate の CPU 時間と同じとは限らない。本番は D1 の行数メーターがなく、AI の呼び出し（`fetch`）が入る。データ量は本番のほうが少ない。
- `cold-cpu` は、デプロイを繰り返すので、ほかの人がステージングを使っていない時間に流す。
