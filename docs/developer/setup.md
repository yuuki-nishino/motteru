# 開発環境のセットアップ

Node 24 と npm を使う。pnpm は使わない。

## 手元で動かす

```sh
npm ci
cp .dev.vars.example .dev.vars
```

`.dev.vars` の `GOOGLE_CLIENT_SECRET` に Google Cloud Console の OAuth クライアントのシークレットを入れる。このファイルは gitignore 済みで、コミットしない。ログインを通さず画面だけ確かめるなら、ダミーの値のままでよい。

```sh
npm run db:migrate:local
npm run dev
```

http://localhost:5173 を開く。Google のログインボタンは、`localhost:5173` を登録済みのリダイレクト URI（`/api/auth/google/callback`）にして Google へ遷移する。

`.dev.vars` の `E2E_LOGIN_SECRET` がある間は、`POST /api/test/login` が手元で有効になる。`EXPOSE_D1_ROWS=1` があると、レスポンスに `x-d1-rows-read` が付く。

`npm ci` は `.npmrc` の `legacy-peer-deps=true` を使う。npm の依存解決が vitest 4 の任意の peer 依存で失敗するため。

## コマンド

| コマンド | 中身 |
|---|---|
| `npm run typecheck` | 3つの tsconfig（web、worker とテスト、node のスクリプト）を `tsc -b` で通す |
| `npm test` | vitest。Workers のランタイム（miniflare）と D1 のローカルで動く |
| `npm run build` | Worker と SPA を `dist/` に出す |
| `npm run db:generate` | `src/server/db/schema.ts` の変更から `migrations/` に SQL を出す |
| `npm run e2e` | Playwright（下を参照） |
| `npm run probe` | `scripts/probe.ts`（下を参照） |
| `npm run check-ledger -- --local` | 品目ごとに `sum(delta)` と `sum(remaining)` を比べる（下を参照） |

スキーマを変えたら `npm run db:generate` を実行して、出た SQL をコミットする。CI は、スキーマと `migrations/` がずれていると落ちる。

## Cloudflare への最初のデプロイ

デプロイは私（運用者）が実行する。エージェントは実行しない。

`wrangler` のコマンドは、`vite build` のあとに `dist/` の設定へ読み替えられることがある。環境を取り違えないために、すべて `--config wrangler.jsonc` を付ける。

### 1. ログインと D1 の作成

```sh
npx wrangler login
npx wrangler d1 create motteru
npx wrangler d1 create motteru-staging
```

出力された `database_id` を `wrangler.jsonc` の `TODO-fill-with-id-from-...` の2か所に入れる（トップレベルが本番、`env.staging` がステージング）。

### 2. マイグレーション

```sh
npx wrangler d1 migrations apply motteru --remote --config wrangler.jsonc
npx wrangler d1 migrations apply motteru-staging --remote --config wrangler.jsonc --env staging
```

### 3. デプロイ

ステージング。`CLOUDFLARE_ENV` をビルド時に渡すと、`env.staging` の設定（名前、D1、`EXPOSE_D1_ROWS`）が `dist/` に入る。

```sh
CLOUDFLARE_ENV=staging npm run build
npx wrangler deploy
```

本番。

```sh
npm run build
npx wrangler deploy
```

ステージングのビルドのあとに本番へ出すときは、必ず `npm run build` を `CLOUDFLARE_ENV` なしで流し直す。

### 4. シークレット

```sh
npx wrangler secret put GOOGLE_CLIENT_SECRET --config wrangler.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET --config wrangler.jsonc --env staging
npx wrangler secret put E2E_LOGIN_SECRET --config wrangler.jsonc --env staging
npx wrangler secret put OPENAI_API_KEY --config wrangler.jsonc
npx wrangler secret put OPENAI_API_KEY --config wrangler.jsonc --env staging
```

`E2E_LOGIN_SECRET` は本番に入れない。本番に入っていないことが、`POST /api/test/login` が本番で 404 になる条件になる。

`OPENAI_API_KEY` は文章の入力（`POST /api/proposals/text`）が使う。ないと 502 `ai_unavailable` を返す。手元で試すときは `.dev.vars` に書く。ステージングの E2E は、`x-e2e-ai-reply` ヘッダで記録した応答を渡すので、OpenAI を呼ばない。

### 公開 URL

- 本番：https://motteru.24no-yuuki.workers.dev
- ステージング：https://motteru-staging.24no-yuuki.workers.dev

Google の OAuth クライアントには、`http://localhost:5173`、ステージング、本番の3つのオリジンに `/api/auth/google/callback` を付けたリダイレクト URI を登録済み。

## E2E（Playwright）

画面幅 390px のモバイル Chromium で動く。初回だけブラウザを入れる。

```sh
npx playwright install chromium
```

手元。`BASE_URL` を付けないと、マイグレーションと `vite` を自分で起動する（すでに 5173 で動いていれば、それを使う）。

```sh
npm run e2e
```

ステージング。テスト用ログインを使うので `E2E_LOGIN_SECRET` が要る。

```sh
BASE_URL=https://motteru-staging.24no-yuuki.workers.dev E2E_LOGIN_SECRET=<ステージングの値> npm run e2e
```

本番。ログインしていない状態の確認だけを流す。`E2E_LOGIN_SECRET` を渡さないと、ログイン済みのテストは skip になる。

```sh
BASE_URL=https://motteru.24no-yuuki.workers.dev npx playwright test e2e/logged-out.spec.ts
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://motteru.24no-yuuki.workers.dev/api/test/login
```

`curl` は 404 を返すこと。

## probe

品目200件にロット約500件を入れた世帯で、主な API を20回ずつ呼んで、p50 と p95、D1 の読み取り行数（`x-d1-rows-read`、ステージングと `EXPOSE_D1_ROWS=1` の手元だけ）を出す。

```sh
BASE_URL=https://motteru-staging.24no-yuuki.workers.dev E2E_LOGIN_SECRET=<ステージングの値> npm run probe
```

本番を測るときは、自分のログイン済みの Cookie を渡す（ブラウザの開発者ツールから `motteru_session` の値をコピーする）。

```sh
BASE_URL=https://motteru.24no-yuuki.workers.dev PROBE_COOKIE='motteru_session=<値>' npm run probe
```

ログインのコールバックの CPU 時間は、`wrangler tail` で見る。

```sh
npx wrangler tail --config wrangler.jsonc --env staging --format json
```

## cold-cpu

新しい isolate の最初のリクエストの CPU 時間を、ステージングで測る（[ADR 0009](../adr/0009-warm-everyday-routes.md)）。同じビルドを `wrangler deploy` し直して isolate を入れ替え、主なルートを cold、warm の順に2回ずつ呼んで、`wrangler tail` の `cpuTime` を読む。1ラウンドに約1.5分かかる。デプロイするので、ステージングのビルドを先に作る（本番のビルドだと止まる）。

```sh
CLOUDFLARE_ENV=staging npm run build
set -a; . ./.dev.vars.staging; set +a
npm run cold-cpu -- --label after --rounds 8 --out report.json
```

## 音声の試験（PR9、ステージングだけ）

ブラウザの音声認識と AI の文字起こしを、iPhone の Safari で比べる（[ADR 0010](../adr/0010-voice-input.md)）。

- 画面：https://motteru-staging.24no-yuuki.workers.dev/lab/voice（ステージングでログインして開く。20文を読み上げる）。
- 出るのはステージングだけ。API（`/api/lab/*`）は、環境変数 `LAB_VOICE=1` があるときだけ開く。これは `wrangler.jsonc` の `env.staging` にだけある。画面は、`CLOUDFLARE_ENV=staging` のビルドにだけ入る。本番のビルドには入らず、API も 404 を返す。
- 文字起こしは `gpt-transcribe`（`OPENAI_API_KEY` をステージングの Worker の secret に入れておく）。録音は1回 1 MB まで。
- マイグレーション `0009_lab_voice_result.sql` をステージングに流してから、ステージングのビルドをデプロイする。
- 結果の採点：`npm run eval:voice -- --only iPhone`。ステージングの D1 を `wrangler d1 execute --remote` で SELECT するだけ。`eval/reports/<日付>-<時刻>-voice.md`（gitignore 済み）に出る。
- Playwright（`e2e/voice-lab.spec.ts`）：Chromium の偽のマイクに `e2e/fixtures/s01-kyoko.wav`（macOS の `say -v Kyoko` と `afconvert` で作った）を流し、SpeechRecognition は差し替える。AI の文字起こしは本物の OpenAI を数回呼ぶ。`BASE_URL` をステージングにして流す。

## check-ledger

品目ごとに、増減イベントの `sum(delta)` とロットの `sum(remaining)` を比べる。ずれた品目を列挙して、1件でもあれば exit 1。内部で `wrangler d1 execute` を呼ぶ。

```sh
npm run check-ledger -- --local
npm run check-ledger -- --remote --env staging
npm run check-ledger -- --remote
```

`--env` を付けると、D1 の名前は `motteru-<env>`。ほかの名前は `--db <名前>` で渡す。`--remote` は `wrangler login` 済みで、本番とステージングの読み取りだけをする。
