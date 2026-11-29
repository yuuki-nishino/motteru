# 0001. 技術スタックとデプロイ先

- 状態：採用（PR1 で確かめる）
- 日付：2026-11-30

## 決めたこと

- デプロイ先は Cloudflare にする。API は Workers（Hono）、DB は D1（Drizzle ORM）、画面は同じ Worker の静的アセットとして配る。
- 画面は React（Vite）の SPA にする。ネイティブアプリにするときは Capacitor で包む。
- 言語は TypeScript にする。サーバーとブラウザで `src/shared` の zod スキーマと型を共有する。
- Google ログインは自前で作る。OIDC の Authorization Code と PKCE を `arctic` で行い、ID トークンを検証して、[domain-model.md](../design/domain-model.md) の User と Identity に書く。セッションは D1 に置き、HttpOnly の Cookie で渡す。
- R2 は使わない。レシート画像は保存しないため。

## 比べた軸と結果

数字は 2026-11-30 に料金ページで確かめた。motteru の使い方の見積もりは、2〜3人の世帯で1日500リクエスト、品目200件、ロット500件とした（推測）。

| 軸 | Cloudflare（Workers・D1） | Firebase（Auth・Firestore・Functions） |
|---|---|---|
| Google ログイン | 組み込みはない。OIDC を自前で書く（約150行の見込み）。Apple も同じやり方で足せる | Firebase Auth で数行。Apple もある。ネイティブの SDK もある |
| 世帯ごとのデータの分離 | サーバーのコードで守る。全クエリに `household_id`、複合外部キー、ルート一覧から生成する拒否テスト | Security Rules で守る。クライアントが直接読むので、ルールが唯一の壁になる。ルールは別の言語で、エミュレータでテストする |
| 無料枠 | Workers は1日10万リクエスト、1回の CPU 時間は 10ms。D1 は1日500万行の読み取り、10万行の書き込み、5GB。超えると課金されずに失敗する | Firestore は1日5万回の読み取り、2万回の書き込み（記憶による。未確認）。外部 API を呼ぶ Cloud Functions は Blaze（従量課金、カード登録が要る）が要る |
| 見積もりとの比較 | 一覧1回の読み取りを約1,000行とすると、1日100回で10万行。上限の2%（推測） | 読み取りはドキュメント単位。ロットまで読むと一覧1回で約700回、合計を品目に持たせても約200回。1日70〜250回で上限に届く（推測） |
| ネイティブで再利用できるコード | API は普通の HTTP。画面は Capacitor でそのまま使う。ネイティブでは Cookie の代わりに Bearer トークンを使う | Firebase JS SDK は Capacitor でも動く。画面は同じ |
| 1 のデータの形との相性 | 表とインデックスがそのまま書ける。`CHECK (remaining >= 0)`、部分一意インデックス、複合外部キーで不変条件を DB が守る。batch は1つのトランザクションになる | 個数の合計や「期限が近いロットを全品目から」のような問い合わせに、非正規化した合計と複合インデックスが要る。負にならないことはトランザクションのコードで守る |
| 外部の AI API | Worker から `fetch` で呼べる。無料プランでも動く。待ち時間は CPU 時間に数えない | Functions から呼べるが Blaze が要る。クライアントから直接呼ぶと API キーが漏れる |

## Cloudflare を選んだ理由

1. AI の PR まで、無料プランのままで作れる。Firebase では、文章入力の PR の時点で Blaze に上げるかを決めることになる。
2. 無料枠を超えたときに、勝手に課金されずに止まる。月300円の上限の考え方に合う。止まることが困る場合の判断は、計画の「決めること」に書いた。
3. 在庫ロットの不変条件を DB の制約で守れる。Firestore ではアプリのコードで守ることになる。
4. 世帯の分離を、1つの言語（TypeScript）のテストで確かめられる。

## 画面の技術を React + Capacitor にした理由

| 案 | 良い点 | 悪い点 | 判断 |
|---|---|---|---|
| React（Vite）+ 後で Capacitor | v1 の主役であるスマホのブラウザで、普通の Web として作れる。ネイティブでも画面のコードをほぼそのまま使える | ネイティブらしい操作感は出しにくい。Web を包んだだけのアプリは App Store の審査で弾かれることがあり、カメラや音声などのネイティブ機能を足して避ける | 採用 |
| Expo（React Native + Web） | ネイティブの操作感が出る。1つのコードで iOS、Android、Web を出せる | Web は React Native Web を通すので、日付入力や細かいレイアウトで Web らしさが落ちる。v1 は Web だけなのに、その手間を先に払う | 不採用。ネイティブ化の時期も決まっていないため |
| Next.js | サーバー描画と API が1つにまとまる | ログイン必須のアプリではサーバー描画が要らない。Workers で動かすには OpenNext の層が増える。ネイティブ化では静的に書き出して Capacitor で包むことになり、結局 SPA と同じになる | 不採用 |

Expo を選ばないことで、ネイティブの操作感がどうしても欲しくなったときは、画面を React Native で書き直すことになる。`src/shared` の型とドメイン関数、API はそのまま使える。

## 選ばなかった案

- Firebase（Auth・Firestore・Hosting・Functions）。ログインは最も楽だが、上の理由1と3で選ばなかった。
- Cloudflare で Firebase Auth だけ使う案。ログインのコードは減るが、User と Identity を Firebase 側に持たれる。自前の Identity 表と二重に持つことになるので選ばなかった。
- Better Auth。D1 と Drizzle に対応し、Google と Apple もある。ただし User と Account の表の形をライブラリが決める。v1 で要るのは Google の OIDC だけで、自前のほうがコードを追いやすいと判断した。PR1 で自前の OIDC が200行を大きく超えたら見直す。
- Python のバックエンド。Workers でも Python は動くが、画面と型を共有できないため選ばなかった。

## 知られている弱点

- Workers の無料プランは、1回の CPU 時間が 10ms まで。レシート画像はブラウザで縮めてから送り、Worker は AI へそのまま渡す。レシートの PR で CPU 時間を測る。
- D1 は無料枠を超えると、UTC の0時（日本時間の9時）まで書き込みも読み取りも失敗する。
- iPhone の Capacitor（WKWebView）では、ブラウザの音声認識が使えない見込み（推測）。ネイティブ化のときに音声認識のプラグインに替える。

## PR1 で確かめること

次のどれかが外れたら、この ADR を「見直し」にして新しい ADR を書く。

- Google ログインが、iPhone の Safari と Android の Chrome で最後まで通る。
- 日本のスマホから、`GET /api/me` の p95 が 500ms 以下。
- ログインのコールバックの CPU 時間が 10ms 以下（`wrangler tail` で見る）。
- 自前の OIDC とセッションのコードが200行以下。

## 出典

- [D1 の料金](https://developers.cloudflare.com/d1/platform/pricing/)
- [D1 の無料枠の上限を超えたときの挙動（2026-09-01）](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)
- [Workers の制限](https://developers.cloudflare.com/workers/platform/limits/)
- [Firebase の料金](https://firebase.google.com/pricing)
