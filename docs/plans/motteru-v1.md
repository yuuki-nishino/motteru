# motteru v1 の計画

[requirements.md](../requirements.md) の v1 を、11個の PR に分ける。型とデータの形は [domain-model.md](../design/domain-model.md)、画面の操作との対応は [screen-operations.md](../design/screen-operations.md)、技術の選定は [ADR 0001](../adr/0001-tech-stack-and-hosting.md) にある。

PR4 を入れた時点で、家で手入力の在庫管理を始められる。PR6 で買い物リスト、PR8 で文章入力、PR10 で音声、PR11 でレシートが加わる。

## 着手の順と依存

| PR | 中身 | 依存 | trunk から分けられるか |
|---|---|---|---|
| PR1 | 基盤、Google ログイン、世帯を作る、公開 URL | なし | はい |
| PR2 | 招待リンクで参加、メンバー一覧、ログアウト、世帯名の変更 | PR1 | PR1 のあと、PR3 と並行できる |
| PR3 | カテゴリ・店・品目の手入力と在庫一覧 | PR1 | PR1 のあと、PR2 と並行できる |
| PR4 | 在庫ロットと増減（＋／−、詳細、使い切った、数を0） | PR3 | いいえ |
| PR5 | ホーム（期限が近いもの、最低数を下回った必需品） | PR4 | いいえ |
| PR6 | 買い物リスト（追加、店ごと、チェックして補充） | PR5 | いいえ |
| PR7 | AI の評価：文章・レシート・名寄せ・期限の推定 | PR1 | PR1 のあと、PR2〜PR6 と並行できる |
| PR8 | 文章入力 → 案 → 確認 → 反映 | PR6、PR7、判断 D2 | いいえ |
| PR9 | 音声を文字にするやり方の評価 | PR1 | PR1 のあと、ほかと並行できる |
| PR10 | 入力欄の音声入力 | PR8、PR9 | いいえ |
| PR11 | レシートから補充 | PR8 | いいえ |

```
PR1 ─┬─ PR2
     ├─ PR3 ─ PR4 ─ PR5 ─ PR6 ─┐
     ├─ PR7 ───────────────────┴─ PR8 ─┬─ PR10
     │                                 └─ PR11
     └─ PR9 ─────────────────────────── PR10 へ
```

PR ごとに触るファイルの範囲は、各セクションに書いた。並行できる PR どうしで同じファイルを触るのは、`src/server/routes/index.ts`（ルートの登録）、`src/web/App.tsx`（画面の登録）、`src/web/screens/Settings.tsx`（PR2 と PR3）、`migrations/` の4つだけ。マイグレーションの番号がぶつかったら、あとから入れるほうが振り直す。

画面の操作を変える PR は、マージの前に私（ユーザー）が自分のスマホで見て OK を出す。対象は PR1、PR2、PR3、PR4、PR5、PR6、PR8、PR10、PR11。PR7 と PR9 は画面を変えないので、評価の結果を見てマージする。

## 私が決めること

計画の中では決めない。論点と選択肢だけを書く。

### D1. 無料枠を超えたときに、有料プランを受け入れるか

ADR 0001 の見積もりでは、Cloudflare の無料枠の2%ほどしか使わない（推測）。超えるのは、バグで同じクエリを繰り返したときか、利用者が大きく増えたとき。

| 選択肢 | 結果 |
|---|---|
| A. 受け入れない | 超えた日は、日本時間の9時まで使えない。費用は0円 |
| B. Workers Paid（月5ドル、約750円）まで受け入れる | 止まらない。AI と合わせると月300円の目安を超える |
| C. 先に決めず、超えそうになったら決める | 運用の確認で、Cloudflare のダッシュボードの1日の行数を見る。上限の20%を超えた日があれば決める |

超える見込みが出るまで決めなくてよい。各 PR の性能の欄で、D1 の読み取り行数を測る。

### D2. AI の精度がどこまで出れば合格か。費用と精度のどちらを取るか

PR7 の評価の結果を見て決める。PR7 は、次の形の表を出して止まる。

| モデル | 操作の正解率 | 名寄せの正解率 | 期限 ±2日の率 | 1回の費用 | 月の費用の見積もり |
|---|---|---|---|---|---|

決め方の選択肢。

| 選択肢 | 中身 |
|---|---|
| A. 精度を先に決める | 例：操作の正解率90%以上のうち、いちばん安いもの |
| B. 費用を先に決める | 例：月300円に収まるもののうち、いちばん精度が高いもの |
| C. 両方の下限を決める | 例：80%以上かつ月300円以下。満たすものがなければ、プロンプトやモデルを変えて測り直す |

確認画面で必ず直せるので、精度が低いほど直す手間が増える。この手間をどこまで許すかが論点になる。

## 検証の共通の仕組み

PR1 で作り、以後の PR が使う。

- **環境**。本番（`motteru.<account>.workers.dev`）と、ステージング（`motteru-staging.<account>.workers.dev`）を分ける。D1 も別にする。
- **E2E 用のログイン**。ステージングだけに `POST /api/test/login` を置く。`E2E_LOGIN_SECRET` が設定されているときだけルートを登録する。本番の設定にこの secret はない。「本番の Worker でこのルートが 404 を返す」ことを PR1 のテストで確かめる。
- **Playwright**。`e2e/` に置く。画面幅 390px の iPhone 相当で、ステージングの公開 URL に対して動かす。本番には、ログインしていない状態の確認（ログイン画面が出る、Google への遷移の URL が正しい）だけを流す。
- **拒否テスト**。`src/server/routes/index.ts` のルート一覧から、世帯のデータを扱う全ルートについて「別の世帯のユーザーで呼ぶと 404」を生成する。ルートを足すと、テストも自動で増える。
- **probe**。`scripts/probe.ts` は、ステージングの主な API を20回ずつ呼び、p50 と p95 の時間と、D1 の読み取り行数（ステージングだけ `x-d1-rows-read` ヘッダで返す）を出す。各 PR の性能の欄は、この数字を使う。基準は、その PR を入れる前の trunk で先に測る。
- **ログイン済みの本番の確認**。Google ログインは自動化しない。私が自分のスマホで確かめる。

## PR1. 基盤、Google ログイン、世帯を作る、公開 URL

担当：ユーザー（Claude Code）

**目的**。Google でログインし、世帯を作り、公開 URL で動く。ADR 0001 の判断が正しいかを、ここで確かめる。

- [ ] 依存：なし
- [ ] 触るファイル：`package.json`、`vite.config.ts`、`wrangler.jsonc`、`tsconfig.json`、`drizzle.config.ts`、`src/shared/`（ID と日付の型）、`src/server/index.ts`、`src/server/auth/`、`src/server/db/schema.ts`（user、identity、session、household、membership、category）、`src/server/db/repo/`、`src/server/commands/createHousehold.ts`、`src/server/routes/`、`src/web/`（ログイン、世帯名の入力、空のタブ4つ）、`migrations/0001_*.sql`、`e2e/`、`scripts/probe.ts`、`.github/workflows/ci.yml`、`docs/developer/setup.md`
- [ ] 作るもの：OIDC（Authorization Code と PKCE）、ID トークンの検証、User と Identity の作成、D1 のセッション、`createHousehold`（初期カテゴリ4件つき）、`HouseholdScope` を受け取るリポジトリ、ステージングと本番のデプロイ、上の「検証の共通の仕組み」
- [ ] 見える結果：公開 URL を開くと Google ログインが出る。初めてなら世帯名を入れ、下のタブ4つがある空のホームが出る。2回目は直接ホームが出る

受け入れ条件

- [ ] 同じ Google アカウントで2回ログインしても、User と Identity は1つずつ
- [ ] ログインしていないと、`/api/*` は 401 を返す
- [ ] 世帯のないユーザーは、世帯名の入力画面に移る
- [ ] 本番の Worker で `/api/test/login` が 404 を返す

検証

- [ ] 単体：ID トークンの検証（署名、`aud`、`iss`、期限が違うものを拒否する）。Identity の upsert が冪等であること
- [ ] 単体：拒否テストの生成の仕組み（PR1 の時点の対象は `GET /api/household`）
- [ ] ライブ：ステージングで Playwright（390px）。テスト用ログイン → 世帯名を入れる → ホームが出る。本番ではログイン画面と、Google への遷移の URL（`client_id`、`code_challenge`、`redirect_uri`）を確かめる
- [ ] ライブ：私の iPhone の Safari で、本番に Google ログインして世帯を作る。家族の Android の Chrome でもログインまで通す
- [ ] 性能：`GET /api/me` の p95（probe、日本の回線から）。基準は初回なのでなし。500ms を超えたら落とす。ログインのコールバックの CPU 時間（`wrangler tail`）。10ms を超えたら落とす
- [ ] ADR 0001 の「PR1 で確かめること」4項目の結果を PR に書く。1つでも外れたら、PR2 に進む前に ADR を見直す

## PR2. 招待リンクで参加、メンバー一覧、ログアウト、世帯名の変更

担当：Claude Code（poteto-mode。実装は pstack:poteto-agent、Sonnet high）

**目的**。家族が招待リンクで同じ世帯に入れる。

- [ ] 依存：PR1
- [ ] 触るファイル：`src/server/db/schema.ts`（invitation）、`src/server/commands/createInvitation.ts`、`src/server/commands/acceptInvitation.ts`、`src/server/commands/renameHousehold.ts`、`src/server/routes/invitations.ts`、`src/web/screens/Settings.tsx`（世帯名、メンバーと招待、ログアウト）、`src/web/screens/Invite.tsx`、`migrations/`、`e2e/invite.spec.ts`
- [ ] 作るもの：招待の作成（7日、1回だけ）、リンクを開く → ログイン → 参加、設定のメンバー一覧、ログアウト、設定で世帯名を変える（`renameHousehold`）
- [ ] 見える結果：設定で「メンバーを招待」を押すと共有シートが出る。受け取った人がリンクを開いてログインすると、同じ世帯のホームが出る

受け入れ条件

- [ ] 期限切れ、使用済み、取り消し済みのリンクは、参加できない理由を出す
- [ ] すでに別の世帯に入っている人は参加できない（I6）
- [ ] 招待トークンは DB にハッシュだけを置く
- [ ] 世帯のメンバーなら誰でも世帯名を変えられる。空の名前は受け付けない

検証

- [ ] 単体：招待の状態ごとの受け入れ可否。2回受けても Membership は1つ
- [ ] 単体：拒否テスト。別の世帯の招待を取り消せないこと（生成されたテストに招待のルートが加わる）。世帯名の変更は自分の世帯だけに効くこと
- [ ] ライブ：ステージングで Playwright（390px）。ユーザー A が招待を作る → ユーザー B がリンクを開いてログイン → B の設定に A と B が出る。期限を過ぎたリンクではエラーが出る
- [ ] ライブ：私の招待で、家族が自分のスマホから本番の世帯に入る
- [ ] 性能：`POST /api/invitations/:token/accept` の p95。PR1 の `GET /api/me` の基準に 200ms を足した値を超えたら落とす

## PR3. カテゴリ・店・品目の手入力と在庫一覧

担当：Claude Code（poteto-mode。実装は pstack:poteto-agent、Sonnet high）

**目的**。品目を手で登録・編集でき、在庫一覧で検索・絞り込み・並び替えができる。個数はまだ全部0。

- [ ] 依存：PR1
- [ ] 触るファイル：`src/server/db/schema.ts`（store、item）、`src/server/commands/`（品目、カテゴリ、店）、`src/server/routes/items.ts`、`src/server/routes/categories.ts`、`src/server/routes/stores.ts`、`src/web/screens/Inventory.tsx`、`src/web/screens/ItemForm.tsx`、`src/web/screens/Settings.tsx`（カテゴリと店）、`migrations/`、`e2e/items.spec.ts`
- [ ] 作るもの：カテゴリと店の追加・名前の変更・削除、品目の作成・編集・アーカイブ（名前、単位、カテゴリ、最低数、普段買う店）、在庫一覧（検索、カテゴリで絞り込み、名前順、カテゴリ順）
- [ ] 見える結果：品目を作ると在庫一覧に出る。カテゴリのチップで絞り込める

受け入れ条件

- [ ] カテゴリを消すときは、品目の移し先を選ばせる。店を消すと、その店の品目は「店未設定」になる
- [ ] 最低数を空にすると、必需品の印が消える
- [ ] `item.barcode` の列と部分一意インデックスがある（画面には出さない）

検証

- [ ] 単体：`deleteCategory` と `deleteStore` の後始末。複合外部キーで、別の世帯のカテゴリを品目に設定できないこと
- [ ] 単体：拒否テスト（品目、カテゴリ、店のルートが加わる）
- [ ] ライブ：ステージングで Playwright（390px）。品目を3つ作る → 検索で1つに絞る → 「調味料」で絞り込む → 名前順に並ぶ。行が 390px で折り返して崩れないこと
- [ ] 性能：品目200件の世帯で `GET /api/inventory` の p95 と D1 の読み取り行数。p95 が 500ms、読み取りが 1,000行を超えたら落とす

## PR4. 在庫ロットと増減

担当：メイン（設計・レビュー・検証）、サーバー側は `pstack:poteto-agent`（sonnet）、画面と E2E は別の `pstack:poteto-agent`（sonnet）。サーバー側が終わってから画面に着手する（`shared/api.ts` を共有するため）

**目的**。＋／− で個数を変えられ、− は期限が近いロットから減る。この PR のあと、家で手入力で使い始める。

- [ ] 依存：PR3
- [ ] 触るファイル：`src/shared/stock.ts`（`allocateConsumption`）、`src/server/db/schema.ts`（lot、stock_event、stock_event_line）、`src/server/commands/restock.ts`、`src/server/commands/consume.ts`、`src/server/commands/adjustLot.ts`、`src/server/routes/stock.ts`、`src/web/screens/Inventory.tsx`（＋／−、期限が近い順、複数選択の「数を0にする」）、`src/web/screens/ItemDetail.tsx`、`scripts/check-ledger.ts`、`migrations/`、`e2e/stock.spec.ts`
- [ ] 作るもの：`restock`、`consume`、`adjustLot`、品目の詳細（合計、ロットごとの購入日・個数・期限、使い切った）、在庫一覧の ＋／− と期限が近い順、複数選択と「数を0にする」
- [ ] 見える結果：牛乳を期限違いで2回補充し、− を押すと、詳細で期限が近いほうの個数が減っている

受け入れ条件

- [ ] 個数が0の品目では − を押せない。サーバーも `insufficient_stock` を返す
- [ ] 同じ `requestId` を2回送っても1回分だけ反映する（I4）
- [ ] すべての増減で、イベントがロットの変更と同じ batch に入る（I3）

検証

- [ ] 単体（property-based test、fast-check）：任意のロットの並びと消費の個数について、(1) 減らした合計が消費の個数と等しい、(2) どのロットも負にならない、(3) 期限がより遅いロットが減っているなら、それより早いロットは0になっている、(4) 合計を超える消費は拒否される
- [ ] 単体：D1 のローカル（miniflare）で、同じ品目に − を10本同時に送る。残りが5なら、5本が成功し5本が `insufficient_stock` になり、`remaining` は0で止まる
- [ ] 単体：拒否テスト（増減とロットのルートが加わる）
- [ ] ライブ：ステージングで Playwright（390px）。補充を2回 → − → 詳細で期限の近いロットが減っている。複数選択で3品目を選ぶ → 「数を0にする」 → 3品目が0。最後に `scripts/check-ledger.ts` をステージングに流して、ずれが0件
- [ ] ライブ：私が自宅の在庫を20品目以上入れて、1日使う
- [ ] 性能：品目200件、ロット500件で `GET /api/inventory` の p95 と読み取り行数。基準は PR3 の値。p95 が基準より 200ms 以上遅いか、読み取りが 2,000行を超えたら落とす。`POST /api/stock/consume` の p95 が 500ms を超えたら落とす

## PR5. ホーム

担当：メイン（設計・レビュー・検証）、実装と E2E は `pstack:poteto-agent`（sonnet high）。サーバーと画面は小さいので1人に任せる

**目的**。ホームで、期限が近いものと、最低数を下回った必需品がわかる。

- [x] 依存：PR4
- [x] 触るファイル：`src/shared/stock.ts`（期限が近いかの判定）、`src/server/routes/home.ts`、`src/web/screens/Home.tsx`、`e2e/home.spec.ts`
- [x] 作るもの：期限が近いもの（3日以内、近い順）、最低数を下回った必需品。入力欄と「リストに追加」の見た目だけ置き、PR6 と PR8 でつなぐ
- [x] 見える結果：期限が明日のロットがあると「明日まで」と出る。最低数2で残り1の必需品が出る

受け入れ条件

- [x] 「今日」は世帯のタイムゾーン（Asia/Tokyo）で決める。UTC の日付のずれがない
- [x] 期限なしのロットは「期限が近いもの」に出ない

検証

- [x] 単体：期限の判定を、日本時間の 0:30 と 23:30 の両方で確かめる
- [x] ライブ：ステージングで Playwright（390px）。期限が明日のロットと、最低数を下回った品目を作る → ホームに両方が出る → 行を押すと詳細へ移る
- [x] 性能：`GET /api/home` の p95 と読み取り行数（ロット500件）。p95 が 500ms、読み取りが 1,500行を超えたら落とす。v1 の目安の形（品目200件、最低数は一部）で満たす。最低数のある品目が200件以上ある形などの極端な形は 1,500行を超えるのを受け入れた（ADR 0006）

## PR6. 買い物リスト

担当：メイン（設計・レビュー・検証）、実装と E2E は `pstack:poteto-agent`（sonnet high）。サーバーから画面の順に1人で進める（`shared/api.ts` を共有するため）。データの形は [domain-model.md の買い物リスト](../design/domain-model.md#買い物リスト)

**目的**。買い物リストを店ごとに見られ、チェック → 確認で補充できる。

- [x] 依存：PR5
- [x] 触るファイル：`src/server/db/schema.ts`（shopping_list_entry）、`src/server/commands/addToShoppingList.ts`、`src/server/commands/removeFromShoppingList.ts`、`src/server/commands/checkShoppingEntry.ts`、`src/server/commands/restock.ts`（open な項目を bought にする）、`src/server/routes/shopping.ts`、`src/web/screens/Shopping.tsx`、`src/web/screens/ShoppingCheck.tsx`、`src/web/screens/Home.tsx`、`src/web/screens/ItemDetail.tsx`、`src/web/screens/Inventory.tsx`（複数選択の「買い物リストへ追加」）、`migrations/`、`e2e/shopping.spec.ts`
- [x] 作るもの：ホーム・詳細・複数選択からの追加、店ごとと「まとめて」の表示、チェック → 個数と期限の確認 → 補充、bought の3日間の表示、リストから外す
- [x] 見える結果：ホームで卵の「リストに追加」を押すと、買い物リストのスーパーAの下に出る。チェックして「補充する」を押すと、在庫の卵が増え、リストでは取り消し線になる

受け入れ条件

- [x] 同じ品目を2回追加しても1件（I7）。ホームの表示が「追加済み」になる
- [x] 店が未設定の品目は「店未設定」にまとまる
- [x] 期限の初期値は空欄（推定は PR8 でつなぐ）

検証

- [x] 単体：`checkShoppingEntry` で、ロットの追加、イベント、リスト項目の bought が1つの batch に入る。二重に押しても補充は1回
- [x] 単体：拒否テスト（買い物リストのルートが加わる）
- [x] ライブ：ステージングで Playwright（390px）。ホームから2品目、複数選択から1品目を追加 → 店ごとに分かれて出る → 1件チェック → 個数を2にして補充 → 在庫一覧で個数が2増えている
- [ ] ライブ：私が実際の買い物で1回使う
- [x] 性能：`GET /api/shopping` の p95。500ms を超えたら落とす（ステージング、品目200件、リスト項目34件：p95 188ms、読み取り233行）

## PR7. AI の評価：文章・レシート・名寄せ・期限の推定

担当：Claude Code（poteto-mode。コードはサブエージェント）

**目的**。画面をつなぐ前に、モデル、名寄せ、期限の推定のやり方を、実物のデータの精度と費用で決める。画面は変えない。

- [ ] 依存：PR1（`src/shared` の型を使う）
- [ ] 触るファイル：`eval/`（スクリプト、プロンプト、採点）、`eval/data/text/*.jsonl`、`eval/data/receipts/`（実物は `.gitignore`。期待値の JSON だけをコミットする）、`eval/reports/`、`src/shared/proposal.ts`（案の zod スキーマ）、`docs/adr/0008-ai-models.md`（D2 を決めたあと）
- [ ] 作るもの：
  - 文例50文（私が実生活から書く）と、それぞれの期待する案（補充・消費・リスト追加・新しい品目）
  - 実物のレシート20枚の写真と、期待する品目・個数
  - 名寄せ用の品目マスタ（PR4 以降の自宅の品目を書き出したもの）
  - 期限の推定の比べ方。(a) カテゴリや品目の種類ごとの目安日数の表、(b) 毎回 AI に聞く
  - 候補のモデル。各社の小型モデル2〜3個と中型1個。具体的なモデルと単価は、着手の日の料金ページで決める
  - 月の費用の見積もり。前提は1日10回の文章入力と、週3枚のレシート（仮。私が直してよい）
- [ ] 見える結果：`npm run eval` で、上の D2 の表が `eval/reports/<日付>.md` に出る

受け入れ条件

- [x] 同じモデルで2回流したときの正解率の差を、表に書く（ばらつきの幅）
- [x] 費用は、応答に含まれるトークン数と、料金ページの単価から計算する。計算式をレポートに書く
- [x] レシートの画像は、評価のあとにどこにも残らない（ローカルの `eval/data/receipts/` を除く）

検証

- [ ] 評価の数字：操作単位の正解率（種類、品目、個数がすべて合っている）、名寄せの top-1 正解率（既存の品目か「新しい品目」か）、期限が正解から ±2日以内の率、レシートの品目の再現率と適合率、1回あたりの費用、p95 の時間
- [x] 採点のコードの単体テスト：わざと間違えた案を採点して、期待どおりに減点される
- [ ] 結果の表を私に渡して止まる。D2 を私が決めたら、ADR 0008 を書いてマージする

## PR8. 文章入力 → 案 → 確認 → 反映

担当：

**目的**。文章を入力すると補充・消費・リスト追加の案が出て、確認画面で直してから反映できる。

- [ ] 依存：PR6、PR7、D2
- [ ] 触るファイル：`src/server/ai/`（PR7 で決めたモデルの呼び出し、名寄せ、期限の推定）、`src/server/db/schema.ts`（ai_usage、期限の目安日数を使うならその列）、`src/server/routes/proposals.ts`、`src/server/commands/applyProposal.ts`、`src/web/screens/InputSheet.tsx`、`src/web/screens/Confirm.tsx`、`src/web/screens/ShoppingCheck.tsx`（期限の初期値）、`src/web/App.tsx`（どの画面からも開く ＋ ボタン）、`migrations/`、`e2e/proposal.spec.ts`
- [ ] 作るもの：入力シート、`POST /api/proposals/text`、確認画面（補充・消費・リスト追加・新しい品目に分ける、1件ずつ直す・外す・当てはめ直す、必需品の使い切りに「リストにも入れますか？」）、`applyProposal`、AI の利用記録、設定に今月の AI の費用
- [ ] 見える結果：モックの文「牛乳2本と卵、ヨーグルトを買った。醤油を使い切った。洗剤を買い物リストに入れておいて」で、モックの確認画面と同じ5件が出る。反映すると在庫とリストが変わる

受け入れ条件

- [ ] 確認画面を通さずに在庫が変わる道がない
- [ ] AI の応答は zod で解析する。形が合わない応答は「案を作れませんでした」と出し、在庫を変えない
- [ ] `applyProposal` は全部反映するか、何も反映しないか
- [ ] AI を呼ぶたびに AiUsage が1行増える。入力の文章は保存しない

検証

- [ ] 単体：`applyProposal` を property-based test で。任意の案について、反映のあとに I1 と I3 が成り立つ
- [ ] 単体：AI の呼び出しは、記録した応答で置き換えてテストする
- [ ] 単体：拒否テスト（案と反映のルートが加わる。別の世帯の品目 ID を案に入れると 404）
- [ ] ライブ：ステージングで Playwright（390px）。AI は記録した応答に差し替えて、入力 → 確認画面で1件外す → 1件の個数を直す → 反映 → 在庫とリストが直したとおりに変わっている
- [ ] ライブ：本番で、私が文例を10文入れて、確認画面で直した件数を数える
- [ ] 評価の数字：PR7 のスクリプトを本番と同じプロンプトで流し直し、D2 の合格ラインを下回っていないこと
- [ ] 性能：`POST /api/proposals/text` の p95（AI の待ち時間を含む）と、Worker の CPU 時間。CPU 時間が 10ms を超えたら落とす

## PR9. 音声を文字にするやり方の評価

担当：

**目的**。ブラウザの音声認識と AI の文字起こしを、iPhone の Safari と Android の Chrome で比べて、やり方を決める。

- [ ] 依存：PR1
- [ ] 触るファイル：`src/web/screens/lab/VoiceLab.tsx`（ステージングだけに出す試験の画面）、`src/server/routes/lab.ts`（ステージングだけ。AI の文字起こしを呼ぶ）、`eval/voice/`（読み上げる20文と採点）、`eval/reports/`、`docs/adr/0004-voice-input.md`
- [ ] 作るもの：20文を読み上げて、両方のやり方で文字にし、文字の誤り率（CER）を出す画面とスクリプト
- [ ] 見える結果：端末とやり方ごとの CER、文字になるまでの時間、1分あたりの費用の表

受け入れ条件

- [ ] 2つの端末の両方で、動くか動かないかを書く。動かない組み合わせは理由を書く
- [ ] ネイティブ化（Capacitor）でブラウザの音声認識が使えるかの見込みを、ADR 0004 に書く

検証

- [ ] 評価の数字：端末 × やり方ごとの CER、p95 の時間、1分あたりの費用、月の費用の見積もり（1日5回、1回10秒の前提）
- [ ] ライブ：私が iPhone と、家族が Android で、ステージングの試験の画面から20文を読み上げる
- [ ] 結果を私に渡して止まる。やり方を決めたら ADR 0004 を書いてマージする

## PR10. 入力欄の音声入力

担当：

**目的**。話した内容が入力欄に文字で入り、PR8 と同じように案を作れる。

- [ ] 依存：PR8、PR9
- [ ] 触るファイル：`src/web/screens/InputSheet.tsx`（マイクのボタン）、`src/web/voice/`、AI の文字起こしを選んだ場合は `src/server/routes/proposals.ts` と `src/server/ai/`、`src/web/screens/lab/` と `src/server/routes/lab.ts` を消す、`e2e/voice.spec.ts`
- [ ] 作るもの：マイクのボタン、話している間の表示、文字を入力欄に入れる、マイクの許可を断られたときの表示
- [ ] 見える結果：マイクを押して「卵使い切った」と話すと、入力欄にその文字が入る。直して「案を作る」を押せる

受け入れ条件

- [ ] 文字にしたあと、自動で案を作らない。ユーザーが直してから押す
- [ ] 音声認識が使えないブラウザでは、マイクのボタンを出さない

検証

- [ ] 単体：音声の部分を差し替えて、文字が入力欄に入り、自動で送られないこと
- [ ] ライブ：ステージングで Playwright（390px）。Chromium の偽の音声入力（`--use-fake-device-for-media-stream`）で、文字が入力欄に入る。ブラウザの音声認識を選んだ場合は、認識の結果を差し替えて確かめる
- [ ] ライブ：私の iPhone の Safari と、家族の Android の Chrome で、本番で話して反映まで通す
- [ ] 性能：AI の文字起こしを選んだ場合は、10秒の音声で、文字が入るまでの p95。PR9 の値より 1秒以上遅ければ落とす

## PR11. レシートから補充

担当：

**目的**。レシートを撮ると補充の案が出て、反映すると買い物リストの同じ品目が「買った」になる。

- [ ] 依存：PR8（PR7 の評価のうちレシートの結果を使う）
- [ ] 触るファイル：`src/web/receipt/`（撮影、ブラウザで縮める）、`src/web/screens/InputSheet.tsx`（レシートを撮る）、`src/web/screens/Confirm.tsx`（「補充済み」の印）、`src/server/routes/proposals.ts`（`POST /api/proposals/receipt`）、`src/server/ai/`、`e2e/receipt.spec.ts`
- [ ] 作るもの：`<input type="file" accept="image/*" capture="environment">` で撮影、canvas で長い辺を1600pxに縮めて JPEG にする、Worker は画像を保存せずに AI へ渡す、確認画面で直近3日に bought になったリスト項目に「補充済み」をつける
- [ ] 見える結果：スーパーのレシートを撮ると、品目と個数の案が出る。卵がリストにあれば、反映のあとリストで取り消し線になる

受け入れ条件

- [ ] 画像は D1 にも R2 にもログにも残らない
- [ ] 「補充済み」の行は、ユーザーが手で外せる。自動では外さない

検証

- [ ] 単体：Worker の受け取りから AI に渡すまでに、画像を書く関数を呼ばないこと（書き込みの関数を差し替えて、呼ばれた回数が0）
- [ ] 単体：「補充済み」の印の判定（2日前の bought は印あり、4日前は印なし）
- [ ] ライブ：ステージングで Playwright（390px）。AI は記録した応答に差し替えて、レシートの画像を選ぶ → 確認画面で「補充済み」の行を外す → 反映 → リストの同じ品目が bought になっている
- [ ] ライブ：本番で、私が実物のレシートを5枚撮って反映する
- [ ] 評価の数字：PR7 のレシートの評価を本番と同じプロンプトと縮めた画像で流し直し、D2 の合格ラインを下回っていないこと
- [ ] 性能：`POST /api/proposals/receipt` の Worker の CPU 時間（`wrangler tail`）。10ms を超えたら落とす。超えたら、ブラウザで base64 にしてから送る形に変える

## PR のあとの運用の確認

PR ではない。PR11 を入れたあと、私が2週間使って確かめる。

- [ ] 2週間、自宅の在庫を motteru で管理する。困ったことは issue にする
- [ ] 2週間の AiUsage の合計を月に直して、300円程度に収まるかを見る
- [ ] D1 の1日の読み取り行数と書き込み行数の最大を、ダッシュボードで見る

## 完成の条件と、確かめる PR

| 完成の条件（requirements.md） | 確かめる PR | 確かめ方 |
|---|---|---|
| Google アカウントでログインできる | PR1 | 私の iPhone で本番にログイン |
| 招待リンクで家族が世帯に参加し、同じ在庫を見て編集できる | PR2、PR4 | PR2 で家族が参加。PR4 で家族が ＋／− して、私の画面で個数が変わる |
| 品目を手で登録・編集できる（カテゴリ・最低数・普段買う店） | PR3 | Playwright と私の確認 |
| 在庫一覧で検索・絞り込み・並び替え、＋／−、複数選択での追加と数を0 | PR3、PR4、PR6 | 検索と絞り込みは PR3、＋／− と数を0は PR4、複数選択での追加は PR6 |
| 文章の入力で案が出て、確認画面で直してから反映できる | PR8 | Playwright と本番の10文 |
| 音声で話した内容が入力欄に文字で入り、同じように案を作れる | PR10 | iPhone の Safari と Android の Chrome |
| レシートで補充の案が出て、反映すると買い物リストの同じ品目が「買った」になる | PR11 | Playwright と本番の5枚 |
| 買い物リストを店ごとに見られ、チェック → 確認で補充できる | PR6 | Playwright と実際の買い物 |
| ホームに期限が近いものと、最低数を下回った必需品が出る | PR5 | Playwright |
| 実際の自宅の在庫で、2週間使い続けられる | 運用の確認 | 2週間の運用 |
| AI の費用が月300円程度に収まる | PR7（見積もり）、PR8 と PR11（記録）、運用の確認（実績） | AiUsage の合計 |

## まだ確かめていないこと

- ADR 0001 の判断。PR1 で確かめる。
- Firestore の無料枠の数字は記憶によるもので、料金ページでは確かめていない。Firebase を選ばなかったので、判断は変わらない。
- 家族の数人なら、後から書いたほうが勝つ編集とリアルタイムでない同期で困らないこと。PR4 からの運用で確かめる。
- 自前の OIDC が200行に収まること。PR1 で確かめる。
