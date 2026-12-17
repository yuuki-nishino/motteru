# ドメインモデル

motteru v1 の型、不変条件、モジュール構成を書く。要件は [requirements.md](../requirements.md)、画面の操作との対応は [screen-operations.md](screen-operations.md)、技術の選定は [ADR 0001](../adr/0001-tech-stack-and-hosting.md)、在庫の正と同時更新は [ADR 0002](../adr/0002-stock-source-of-truth-and-concurrency.md) にある。

実装に合わせてこのファイルを直す。

## 決めたことの要約

- 在庫の数の正は在庫ロットの残り個数とする。増減イベントは、同じトランザクションで書く記録とする。
- 増減の操作は「1つ減らす」のような差分で送る。「1にする」のような絶対値では送らない。
- 個数が負にならないことは、DB の `CHECK (remaining >= 0)` で守る。
- 世帯の ID はクライアントから受け取らない。サーバーがセッションとメンバーシップから決める。
- 必需品かどうかは `minQuantity` が `null` でないことで表す。別のフラグは持たない。

## 型

TypeScript で書く。ID と日付は、取り違えないようにブランド型にする。外から来たデータ（リクエスト、DB の行、AI の応答）は、境界で zod で解析してからこの型にする。

```ts
type Brand<T, B> = T & { readonly __brand: B }

type UserId = Brand<string, 'UserId'>
type HouseholdId = Brand<string, 'HouseholdId'>
type ItemId = Brand<string, 'ItemId'>
type LotId = Brand<string, 'LotId'>
// ほかの ID も同じ形。値はランダムな UUID で、連番にしない

type Instant = Brand<string, 'Instant'>      // ISO 8601 の UTC 時刻
type LocalDate = Brand<string, 'LocalDate'>  // 'YYYY-MM-DD'。世帯のタイムゾーン（v1 は Asia/Tokyo）の日付
type Count = Brand<number, 'Count'>          // 0 以上の整数
type PositiveCount = Brand<number, 'PositiveCount'> // 1 以上の整数
```

### ユーザーとログイン手段

ユーザーとログイン手段を分ける。Apple ログインは、`provider` に `'apple'` の行を足すだけで入る。

```ts
type User = {
	id: UserId
	displayName: string
	createdAt: Instant
}

type Identity = {
	id: IdentityId
	userId: UserId
	provider: 'google' | 'apple'
	subject: string          // プロバイダの sub。(provider, subject) で一意
	email: string | null     // 表示用。ログインの照合には使わない
	createdAt: Instant
}

type Session = {
	tokenHash: string        // トークンそのものは保存しない。SHA-256 の16進
	userId: UserId
	expiresAt: Instant       // 作ってから30日
}
```

### ログインの流れとセッション（PR1 で実装）

- `GET /api/auth/google/login` が `state` と PKCE の `code_verifier` を作り、`motteru_oidc` という短命（10分）の HttpOnly Cookie に入れて Google へ移す。`redirect_uri` は、リクエストのオリジンに `/api/auth/google/callback` を付けて決める。
- `GET /api/auth/google/callback` は `state` を Cookie と照らし、コードを ID トークンに替え、`jose` で署名（Google の JWKS）、`aud`、`iss`、`exp` を検証する。User と Identity は冪等に作る（同じ Google アカウントなら、何度でも User 1つ、Identity 1つ）。そのあとセッションを作り、生のトークンを `motteru_session`（HttpOnly、SameSite=Lax、https のときは Secure）に入れる。D1 にはハッシュだけを置く。失敗したときは `/?loginError=1` に戻す。
- `GET /api/auth/google/login?next=/invite/<token>` の `next` は、`^/invite/[A-Za-z0-9_-]+$` に合うときだけ受け、`motteru_oidc` の Cookie に `state.code_verifier.next` の形で入れる。コールバックは成功したあと、同じ検査をもう一度して `next` に戻す。合わなければ無視して `/`（オープンリダイレクトの対策）。
- `POST /api/auth/logout`（public）は、Cookie のセッションの行を消し、Cookie を消して 204 を返す。Cookie がなくても 204（冪等）。他のセッションには触らない。
- 初回のリクエストの CPU 時間を 10ms 以下に近づけるため、isolate の起動時（グローバルスコープ）に `warm()` を走らせて、初回コストを先に払う。ログインのコールバック（jose、drizzle、Hono のルーター。[ADR 0003](../adr/0003-warm-up-at-isolate-start.md)）と、ふだんのルート（`/api/me`、`/api/home`、`/api/inventory`、`/api/shopping`、文章の案、反映。[ADR 0009](../adr/0009-warm-everyday-routes.md)）が対象。アプリ（`createApp`）もグローバルスコープで組み立てて、ルーターの構築を起動時に済ませる。グローバルスコープは乱数と本文つきの `Response` を作れないので、ウォームアップは ID を渡す口（`IdFactory`）を使い、Hono を通さずにルートが呼ぶ関数を直接通す。drizzle には `schema` を渡さない（`db.query` は使わない）。
- 認証の結果は `Principal = { user, household | null }`。1回のクエリでセッション、ユーザー、メンバーシップ、世帯をまとめて引く。

### `GET /api/me`

画面は、この応答の `kind` で出す画面を決める。真偽値を散らさない。`401` はログイン画面。

```ts
type MeResponse =
	| { kind: 'needsHousehold'; user: UserDto }
	| { kind: 'member'; user: UserDto; household: HouseholdDto }
```

### HouseholdScope

```ts
type HouseholdScope = { readonly householdId: HouseholdId; readonly userId: UserId }  // 型にブランドが付いていて、`scopeFor` 以外では作れない
```

`scopeFor(principal)` だけが作る。世帯を持たない Principal からは作れない。世帯のデータを扱うリポジトリ関数は、`HouseholdScope` を最初の引数に取る。

### 世帯・メンバー・招待

メンバーシップは世帯とユーザーの多対多の中間表にする。v1 では1人1世帯なので、`membership.user_id` に一意制約をつける。複数の世帯に広げるときは、この制約を外して、セッションに「いま見ている世帯」を足す。

```ts
type Household = {
	id: HouseholdId
	name: string
	timeZone: 'Asia/Tokyo'
	createdAt: Instant
}

type Membership = {
	householdId: HouseholdId
	userId: UserId
	role: 'owner' | 'member'
	joinedAt: Instant
}

type Invitation = {
	id: InvitationId
	householdId: HouseholdId
	tokenHash: string            // トークンそのものは保存しない。SHA-256 の16進。一意
	createdBy: UserId
	createdAt: Instant
	expiresAt: Instant
	state:
		| { kind: 'pending' }
		| { kind: 'accepted'; by: UserId; at: Instant }
		| { kind: 'revoked'; at: Instant }
	// 期限切れは expiresAt と今の時刻から決める。状態としては持たない
}
```

招待リンクは1回だけ使えて、7日で切れる（仮決め）。家族が2人以上いれば、人数分つくる。リンクは `${origin}/invite/${token}`。

DB では `state`、`accepted_by`、`accepted_at`、`revoked_at` の4列で `state` の和型を表す。1つの `CHECK` が、状態ごとに入る列を決める。

| `state` | `accepted_by`、`accepted_at` | `revoked_at` |
|---|---|---|
| `pending` | null | null |
| `accepted` | 両方とも not null | null |
| `revoked` | 両方とも null | not null |

### 招待を受けるとき（PR2 で実装）

`acceptInvitation(db, userId, token, now)` は、1つの D1 batch に3つの文を入れる。

1. `UPDATE invitation SET state = 'accepted', accepted_by = ?, accepted_at = ? WHERE token_hash = ? AND state = 'pending' AND expires_at > now`
2. `INSERT INTO membership ... SELECT household_id, ?, 'member', ? FROM invitation WHERE token_hash = ? AND state = 'accepted' AND accepted_by = ? AND accepted_at = ?`
3. `SELECT household.* FROM household JOIN invitation ON invitation.household_id = household.id WHERE token_hash = ? AND state = 'accepted' AND accepted_by = ? AND accepted_at = ?`。`joined` が世帯の DTO を持つので、ルートは世帯を読み直さない

すでに世帯に入っている人は、`membership.user_id` の一意制約で2つ目の文が失敗し、batch ごと巻き戻る。招待は `pending` のまま残り、別の人が使える（I6）。行が増えたら `joined`。増えなかった、または制約で失敗したときは、招待とメンバーシップ（世帯と結合）を1回の batch で読み直して理由を決める。

```ts
type AcceptResult =
	| { kind: 'joined'; household: HouseholdDto }
	| { kind: 'alreadyInHousehold'; household: HouseholdDto } // 同じ人がもう一度開いた。招待の持ち主が自分のリンクを開いた場合も同じで、招待は使われない
	| { kind: 'unavailable'; reason: 'not_found' | 'expired' | 'used' | 'revoked' }
	| { kind: 'alreadyMember' }                                // 別の世帯のメンバー
```

理由は `alreadyInHousehold`、`alreadyMember`、`not_found`、`revoked`、`used`、`expired` の順に決める。どれにも当たらなければ、元のエラーを投げ直す。

`revokeInvitation(db, scope, invitationId, now)` は、`household_id = scope.householdId AND state = 'pending'` を条件にした UPDATE。0行のときは同じ世帯の中で探し、`revoked` なら `'revoked'`（取り消しは冪等）、`accepted` なら `'used'`、なければ `'notFound'` を返す。

`invitation` には `(household_id, state)` のインデックスがある。`getHousehold` の「期限内の `pending`」の読み取りが、ほかの世帯の招待を数えないようにするため。

`getHousehold` は `categories` と `stores`（どちらも並び順）、`members`（管理者が先、あとは参加順）と `invitations`（`pending` で期限内のもの、新しい順）を返す。生のトークンは保存しないので、あとからリンクを表示することはできない。

### カテゴリ・店・品目

```ts
type Category = {
	id: CategoryId
	householdId: HouseholdId
	name: string
	sortOrder: number
}
// 世帯を作るとき「生鮮食品・調味料・その他食材・日用品」を入れる（sortOrder は 0 から）
// DB には (household_id, id) の一意制約がある。あとの表が複合外部キーで指すため

type Store = {
	id: StoreId
	householdId: HouseholdId
	name: string
	sortOrder: number
}
// DB には (household_id, id) の一意制約がある。item の複合外部キーが指すため

type Item = {
	id: ItemId
	householdId: HouseholdId
	name: string
	unit: string                 // 本・個・パック・袋など。表示にだけ使う
	categoryId: CategoryId
	usualStoreId: StoreId | null // null は「店未設定」
	minQuantity: PositiveCount | null // null なら必需品ではない。DB の CHECK で 1 以上
	shelfLife: ShelfLife         // 補充の期限の初期値に使う日持ち。品目の API には出さない（下の「日持ちの学習」）
	barcode: string | null       // v1 では画面にも API にも出さない。世帯の中で一意
	createdAt: Instant
	updatedAt: Instant
	archivedAt: Instant | null   // 消すときはアーカイブする。イベントから参照されるため
}
```

`item` は `(household_id, id)` の一意制約を持ち、`(household_id, category_id)` と `(household_id, usual_store_id)` の複合外部キーで `category` と `store` を指す。`usual_store_id` が null のときは SQLite が外部キーを検査しないので、店未設定でも入る。別の世帯のカテゴリや店は、DB が拒否する。

### 日持ちの学習（PR8）

補充の期限の初期値のために、品目ごとに日持ちを覚える。列は `item.shelf_life_days INTEGER NULL`（`migrations/0008_item_shelf_life.sql`）。CHECK は `shelf_life_days IS NULL OR shelf_life_days = -1 OR shelf_life_days BETWEEN 0 AND 3650`。リポジトリの境界（`db/repo/shelfLife.ts`）で次の型にして、`-1` は外に出さない。

```ts
type ShelfLife = { kind: 'unknown' } | { kind: 'none' } | { kind: 'days'; days: number }
// NULL = unknown、-1 = none（期限がない品目）、0〜3650 = days
```

- 覚える：期限つきの補充を書くところ（`restock`、`checkShoppingEntry`（`restock` を呼ぶ）、`applyProposal`）は、同じ batch で、その品目の `shelf_life_days` を `expiresOn − purchasedOn`（0〜3650 に丸める）にする。人が期限を空にした補充は変えない。`applyProposal` は、同じ品目に期限つきの補充が複数あれば、書かれた順で最後のものを使う。`adjustLot`（ロットの期限の直し）では覚えない。
- AI が答えたとき：`GET /api/items/:id/expiry-estimate` が `unknown` の品目に1回だけ AI を呼び、答え（日付なら今日からの日数、`null` なら `-1`）を `shelf_life_days IS NULL` のときだけ書く。呼んでいる間に人の補充が先に覚えさせていたら、そちらが残る。

`ai_usage.kind` に `'expiry'` を足した（`0007` は未リリースだったので、その場で直した）。



### カテゴリ・店・品目のコマンド（PR3 で実装）

どれも `HouseholdScope` を受け取り、`household_id = scope.householdId` を条件に入れる。1つのコマンドは1回の D1 呼び出し（複数の文があるものは1つの batch）。

| コマンド | 結果 |
|---|---|
| `createCategory`、`createStore` | 並び順は、その世帯の `max(sort_order) + 1`（空なら 0）。同じ文の中で決める |
| `renameCategory`、`renameStore` | 行がなければ `null`（404） |
| `deleteCategory(id, moveTo)` | batch の1つ目で `item.category_id` を `moveTo` に替え（アーカイブ済みも含む）、2つ目でカテゴリを消す。2つとも「`moveTo` が同じ世帯にある」を条件に持つ。`moveTo` が自分自身、または同じ世帯にないときは何も変えず `invalidTarget`（400）、消す対象がなければ `notFound`（404）。カテゴリは1つ以上残る |
| `deleteStore(id)` | batch の1つ目で `item.usual_store_id` を null にし、2つ目で店を消す |
| `createItem`、`updateItem` | 名前・単位・カテゴリ・店・最低数を受ける。`updateItem` は全項目を送る（PUT）。アーカイブ済みは `notFound`。カテゴリや店が同じ世帯になく外部キーで失敗したときは、読み直して `categoryNotFound` または `storeNotFound`（どちらも 404）を返す。理由を決められない失敗は投げ直す |
| `archiveItem` | `archived_at` を入れる。すでにアーカイブ済みなら元の時刻のまま（冪等）。世帯の中になければ `notFound` |

`GET /api/inventory` は `{ items, categories, stores }` を返す。`items` はアーカイブ済みを除き、各行に `quantity`（`remaining > 0` のロットの `sum(remaining)`）と `nearestExpiresOn`（同じロットの `min(expires_on)`。期限つきのロットがなければ null）を持つ。ロットのない品目は 0 と null。1回の D1 batch で4つの表（item、category、store、lot の品目ごとの集計）を読む。`item` は `(household_id, category_id)` のインデックスの先頭で引くので、アーカイブ済みの行も読む。lot の集計は世帯のロットを品目ごとにまとめるので、アーカイブ済みの品目の行は読んだあとで捨てる（その品目は `items` にないので数えない）。

### 在庫ロットと増減イベント

```ts
type Lot = {
	id: LotId
	householdId: HouseholdId
	itemId: ItemId
	initialQuantity: PositiveCount
	remaining: Count             // CHECK (remaining >= 0)
	expiresOn: LocalDate | null  // null は「期限なし」
	purchasedOn: LocalDate
	createdAt: Instant
}

type StockEvent = {
	id: StockEventId
	householdId: HouseholdId
	actorUserId: UserId
	requestId: string            // クライアントが作る UUID。(householdId, requestId) で一意
	source: 'manual' | 'shopping' | 'text' | 'voice' | 'receipt'
	createdAt: Instant
	lines: StockEventLine[]      // 1行以上。ただし期限だけの adjust は requestId を残すために0行
}

type StockEventLine = {
	eventId: StockEventId
	itemId: ItemId
	lotId: LotId
	delta: number                // 0 ではない整数。+ は増、- は減
	reason: 'restock' | 'consume' | 'adjust'
}
```

品目の今の個数は `remaining` の合計から求める。品目に個数の列は持たない。

DB の制約（`migrations/0004_stock_lot_event.sql`）は次のとおり。

| 表 | 制約 |
|---|---|
| `lot` | `CHECK (initial_quantity >= 1)`、`CHECK (remaining >= 0)`。`(household_id, id)` と `(household_id, id, item_id)` が一意。複合外部キー `(household_id, item_id)` → `item`。部分インデックス `lot_household_item_open (household_id, item_id, expires_on, remaining) WHERE remaining > 0`（[ADR 0004](../adr/0004-lot-open-index.md)）と、`lot_household_expiry_open (household_id, expires_on, id, item_id, remaining) WHERE remaining > 0 AND expires_on IS NOT NULL`（`migrations/0005_home_indexes.sql`、[ADR 0006](../adr/0006-home-query-shape.md)） |
| `stock_event` | `(household_id, request_id)` が一意（I4）。`(household_id, id)` が一意。`CHECK (source IN ('manual', 'shopping', 'text', 'voice', 'receipt'))` |
| `stock_event_line` | 主キー `(event_id, lot_id)`。複合外部キー `(household_id, event_id)` → `stock_event`、`(household_id, lot_id, item_id)` → `lot`（行の `item_id` がロットの品目と食い違えない）。`CHECK`：`restock` なら `delta > 0`、`consume` なら `delta < 0`、`adjust` なら `delta <> 0` |

イベントとロットは削除しない（品目を消すときはアーカイブする）ので、外部キーは `NO ACTION` のままでよい。

### 在庫の増減のコマンド（PR4 で実装）

どれも `HouseholdScope` を受け取り、`household_id = scope.householdId` を条件に入れる。1つのコマンドは1つの D1 batch の書き込み（1回の読み取りを前に置くものがある）。結果は判別共用体で返す。

純粋関数は `src/shared/stock.ts` にあり、サーバーとブラウザの両方が使う。

| 関数 | 中身 |
|---|---|
| `lotOrder(lots)` | `expiresOn` の昇順（null は最後）、次に `purchasedOn`、次に `createdAt`、最後に `id` |
| `allocateConsumption(lots, quantity)` | `{ kind: 'ok', takes: { lotId, take }[] }` か `{ kind: 'insufficient_stock', available }`。`remaining` が 0 のロットは `takes` に入れない |
| `allocateAll(lots)` | `{ all: true }` 用。`remaining > 0` のロットをすべて `takes` にする |
| `todayInTokyo(now)` | Asia/Tokyo の `LocalDate`。`restock` の `purchasedOn` の既定に使う。ホームの「今日」もこれで決める |
| `addDays(date, n)` | `LocalDate` に日数を足す（月や年をまたぐ）。UTC の暦で数える |
| `nearExpiryCutoff(today)` | `addDays(today, NEAR_EXPIRY_DAYS)`（3日、仮決め）。ロットは `remaining > 0` かつ `expiresOn` が null でなく `expiresOn <= cutoff` のとき「期限が近い」。期限切れも含む。SQL の条件はこの値を渡して作る |
| `daysLeft(expiresOn, today)` | `expiresOn` までの日数。期限切れは負、今日は 0 |

I3 は、`takes`（`restock` では1つのロット）という1つの値から、ロットの `UPDATE` とイベントの行の両方を作ることで守る。

| コマンド | 結果 | batch の中身 |
|---|---|---|
| `restock(itemId, quantity, expiresOn, purchasedOn?, requestId, source)` | `ok` / `duplicate`（どちらも `items: { itemId, quantity }[]`）、`itemNotFound` | event の insert、lot の `INSERT ... SELECT ... FROM item WHERE id = ? AND household_id = ? AND archived_at IS NULL`、`+quantity` の行の insert、`expiresOn` があれば品目の `shelf_life_days` を `expiresOn − purchasedOn` にする UPDATE（上の「日持ちの学習」）、品目の個数の SELECT。品目が世帯になければ（アーカイブ済み、別の世帯を含む）lot の行ができず、行の外部キーが失敗して batch ごと戻る。そのあとに、同じ品目の `open` な買い物リスト項目を `bought` にする UPDATE（PR6、下の `restock`（変更））を置く |
| `consume(requestId, source, lines: { itemId, amount: { quantity } \| { all: true } }[])` | `ok` / `duplicate`（`items`）、`itemNotFound`、`insufficient_stock { itemId, available }`、`conflict` | 1つのイベントに全行をまとめる。event の insert、ロットごとの `UPDATE lot SET remaining = remaining - ? WHERE id = ? AND household_id = ?`、ロットごとの行（`-take`）の insert、個数の SELECT |
| `adjustLot(lotId, remaining, expiresOn, requestId)` | `ok` / `duplicate`（`itemId`）、`lotNotFound`、`conflict` | 個数が変わるとき：event の insert、`INSERT ... SELECT ? - remaining FROM lot WHERE id = ?`（delta を batch の中で計算）、`UPDATE lot SET remaining, expires_on`。個数が同じで期限だけ変わるとき：行を持たない event の insert（requestId の記録用。台帳には影響しない）と `UPDATE lot SET expires_on`。どちらも先に requestId を調べ、すでにあれば `duplicate` にする。アーカイブ済みの品目のロットは `lotNotFound` |

`consume` の流れ。

1. 品目（アーカイブ済みを除く）と、`remaining > 0` のロットを1回の batch で読む。品目が1つでも世帯になければ `itemNotFound`。IN の一覧は `json_each(?)` の1つのパラメーターで渡す（D1 は1つの文に束縛できる値が100個まで）。
2. 品目ごとに `allocateConsumption`（`{ all: true }` は `allocateAll`）で割り当てる。1つでも足りなければ、何も書かずに `insufficient_stock`（足りない最初の品目と、その個数）。`{ all: true }` で減らすものがすべてなければ、イベントを作らずに `ok`（個数は 0）。
3. 書く。読んでから書くまでに相手が先に減らして `CHECK (remaining >= 0)` に違反すると、batch は全体が戻る。この失敗は、`requestId` のイベントがあるかを先に確かめ、あれば `duplicate`。なければ、メッセージが `CHECK constraint failed` のときだけ 1 に戻って読み直す。ほかのエラーは投げ直す。
4. 再試行は12回まで（最初の1回と合わせて最大13回）。競り負けた回には必ず相手が1つ成功しているので、同時に13本までなら全部が通る。読み直したあとの合計が足りなければ `insufficient_stock`。足りるのに13回とも競り負ければ `conflict`（409）。再試行の上限は `commands/stockSupport.ts` の `MAX_RETRIES`。

同じ `(household, requestId)` の2回目は、イベントの一意制約で batch が戻る。失敗のあとで `requestId` のイベントを探し、あれば `duplicate` として、そのイベントが触れた品目の今の個数を返す。何も二重には反映しない。同時に同じ `requestId` が届いても、1つだけが書く。

`adjustLot` で2人が同時に同じ個数へ直したときは、後の batch の delta が 0 になり、行の `CHECK` で batch が戻る。読み直すと個数が同じなので、何もせずに `ok` を返す。

### PR4 のルート

| メソッドとパス | access |
|---|---|
| `POST /api/stock/restock` | household（`denial: () => '/api/stock/restock'`、`denialBody`）。本文 `{ requestId(uuid), itemId, quantity(1〜999), expiresOn(LocalDate \| null), purchasedOn? }`。200 `{ items: [{ itemId, quantity }] }`（変更後の個数）。品目がなければ 404 `{ error: 'itemNotFound' }`。`source` は `manual` |
| `POST /api/stock/consume` | household（`denial: () => '/api/stock/consume'`、`denialBody`）。本文 `{ requestId, lines: ({ itemId, quantity } \| { itemId, all: true })[] }`、1〜100行、同じ品目の重複と、`quantity` と `all` の両方は 400。200 は restock と同じ。足りないと 409 `{ error: 'insufficient_stock', itemId, available }`、競り負けが続くと 409 `{ error: 'conflict' }`、品目がなければ 404 `itemNotFound` |
| `PATCH /api/lots/:id` | household（`denial: (v) => '/api/lots/' + v.lotId`、`denialBody`）。本文 `{ requestId, remaining(0〜999), expiresOn }`。200 は品目の詳細（下）。ロットがなければ 404 `{ error: 'lotNotFound' }`、`conflict` は 409 |
| `GET /api/items/:id` | household（`denial: (v) => '/api/items/' + v.itemId`）。200 `{ item, quantity, nearestExpiresOn, lots: [{ id, purchasedOn, expiresOn, remaining, initialQuantity }] }`。`lots` は `remaining > 0` のものだけを `lotOrder` で。アーカイブ済みと別の世帯は 404 |

要求と応答のスキーマは `src/shared/api.ts`（`restockRequestSchema`、`consumeRequestSchema`、`adjustLotRequestSchema`、`stockResponseSchema`、`itemDetailResponseSchema`、`stockErrorSchema`）。画面は同じスキーマを import する。

### PR5 のルート

| メソッドとパス | access |
|---|---|
| `GET /api/home` | household（`caller-scoped`）。200 `{ today, expiring, low }`（`homeResponseSchema`）。`today` はサーバーが `todayInTokyo(now)` で決める。`expiring` は期限が近いロット（アーカイブ済みの品目を除く）を `expiresOn` の昇順、次に品目名、次に `lotId` で最大50行。各行は `{ lotId, itemId, name, unit, remaining, itemQuantity, expiresOn, daysLeft }`。`itemQuantity` は品目の `remaining > 0` のロットの合計。`low` は `{ itemId, name, unit, quantity, minQuantity }` を `quantity / minQuantity` の昇順、次に品目名で並べる |

`GET /api/home` は1回の D1 batch で2つのクエリを読む（[ADR 0006](../adr/0006-home-query-shape.md)）。

- 1つ目（`expiring`）：`nearest` は `lot` と `item` を結び、`expiresOn`、品目名、`lotId` の順に並べて上位50行に絞る。`lot_household_expiry_open` を `(household_id, expires_on)` の範囲で引く。SQLite は期限の同じ日ごとにまとめて並べ替え、50行そろった日で読むのをやめる。次に、`nearest` の行から品目を重複なしで取り出し（`GROUP BY item_id`）、品目ごとに1回だけ `lot_household_item_open` で `remaining` の合計を求める（`quantities`）。最後に `nearest` と `quantities` を `item_id` で結ぶ。`itemQuantity` を行ごとに数えると、1品目にロットが多いとき50回同じ合計を読む。
- 2つ目（`low`）：最低数のある品目を `item_household_essential (household_id, id, name, unit, min_quantity) WHERE min_quantity IS NOT NULL AND archived_at IS NULL` で読み、品目ごとに `lot_household_item_open` で合計を求める。`quantity < minQuantity` の絞り込みと並べ替えはアプリ側で行う（SQL の `HAVING` や外側の `WHERE` に書くと、合計の副問い合わせが2回走って読み取りが増える）。
- 読み取り行数の見立て：`expiring` は、期限が同じ日のロットを3回ずつ（インデックス、`item`、並べ替え）に、期限の近い品目のロット数と同じだけ。`low` は、最低数のある品目1件につき、そのロット数に2を足した行数。

手元の D1（miniflare）で、ロットを500件入れて測った `GET /api/home` の `x-d1-rows-read`（基準は1,500行以下）。

| 形 | 変更前 | 変更後 |
|---|---|---|
| 品目1件、ロット500件、すべて3日以内、最低数なし | 25,508（インデックスだけ足した場合） | 1,208 |
| 品目20件、ロット500件、1割が3日以内、最低数なし | 1,924 | 434 |
| 品目50件、ロット500件、すべて3日以内、最低数なし | 2,101 | 933 |
| 品目100件、ロット500件、3日以内なし、最低数なし | 計測なし | 7 |
| 品目200件、ロット500件、すべて3日以内、最低数なし | 1,863 | 965 |
| 品目200件、ロット500件、1割が3日以内、最低数なし | 計測なし | 491 |
| 品目200件、ロット500件、1割が3日以内、すべて最低数あり | 1,683 | 1,391 |
| 品目1件、ロット500件、すべて3日以内、最低数あり | 27,005 | 1,709（基準超え） |
| 品目200件、ロット500件、すべて3日以内、すべて最低数あり | 2,562 | 1,864（基準超え） |
| 品目500件、ロット500件、すべて3日以内、すべて最低数あり | 3,103 | 2,404（基準超え） |
| 品目500件、ロット500件、3日以内なし、すべて最低数あり | 2,004 | 1,506（基準超え。6行） |
| 品目500件、ロット500件、期限なし、すべて最低数あり | 2,004 | 1,506（基準超え。6行） |
| 品目500件、ロット500件、すべて3日以内、250件アーカイブ、すべて最低数あり | 2,353 | 1,572（基準超え） |

基準を超える5つの形は、最低数のある品目が200件以上あるか、1品目にロットが500件ある形。`low` が品目ごとに合計を読むので、「最低数のある品目数 × 2 + そのロット数」より下がらない。これを下げるには、品目に個数を持たせるなどの変更が要り、[ADR 0002](../adr/0002-stock-source-of-truth-and-concurrency.md) を変えることになるので、ここでは見送った。v1 の目安（品目200件、最低数のある品目はその一部）では基準を満たす。p95 は手元では測っていない。

### 買い物リスト

買い物リストの項目は、必ず品目を指す。未登録のものをリストに入れるときは、先に品目を作る。こうすると、店ごとの表示は `item.usualStoreId` だけで決まる。

```ts
type ShoppingListEntry = {
	id: ShoppingListEntryId
	householdId: HouseholdId
	itemId: ItemId
	quantity: PositiveCount
	addedBy: UserId
	addedAt: Instant
	state:
		| { kind: 'open' }
		| { kind: 'bought'; at: Instant; eventId: StockEventId | null }
	// リストから外すときは行を消す
}
```

`bought` の項目は、買ってから24時間（`BOUGHT_VISIBLE_HOURS`、`src/shared/stock.ts`）、取り消し線つきで表示する。サブ行は「MM/DD 購入済・（チェックした人の名前）」で、MM/DD は買った日（Asia/Tokyo）、名前は `bought` にした `stock_event` の `actor_user_id` の `user.display_name`（設定画面のメンバー一覧と同じ名前）。レシートの確認画面では、この24時間に `bought` になった項目に「補充済み」の印をつける。

店ごとの表示は、項目の店ではなく品目の `usual_store_id` で決まる。リスト上で項目を別の店へ移すと、品目の普段の店が変わる（項目ごとの店は持たない。ADR 0007）。

#### 表と制約（PR6）

`shopping_list_entry`：`id`、`household_id`、`item_id`、`quantity`、`added_by`（user）、`added_at`、`state`（`'open' | 'bought'`）、`bought_at`、`event_id`。

| 制約 | 中身 |
|---|---|
| 一意 | `(household_id, id)` |
| 外部キー | `(household_id, item_id)` → `item`、`(household_id, event_id)` → `stock_event`、`added_by` → `user` |
| `CHECK` | `quantity BETWEEN 1 AND 999`。`state` は1つの `CHECK` で決める：`open` なら `bought_at` と `event_id` が null、`bought` なら `bought_at` が not null（`event_id` は null でもよい。将来、イベントなしで bought にする経路のため）。`state` がこの2つ以外の値なら、どちらにも当たらず拒否される |
| I7 | 部分一意インデックス `shopping_open_item (household_id, item_id) WHERE state = 'open'` |
| 読み取り | `shopping_household_bought (household_id, bought_at) WHERE state = 'bought'`。24時間の `bought` を範囲で引く。`open` は I7 のインデックスで引く |

`migrations/0006_shopping_list.sql` が作る。`stock_event` への外部キーは `(household_id, event_id)` の複合で、`event_id` が null のときは SQLite が検査しない。

`bought` の行は消さずに残す。表示から外れるだけ。もう一度リストに入れると、新しい `open` の行ができる。

#### コマンド（PR6）

| コマンド | 結果 | batch の中身 |
|---|---|---|
| `addToShoppingList(lines: { itemId, quantity }[])` | `ok`（`itemIds`）、`itemNotFound` | 先に品目（アーカイブ済みを除く）を1回読み、1つでも世帯になければ何も書かずに `itemNotFound`。行ごとに `INSERT ... ON CONFLICT DO NOTHING`。すでに `open` な項目がある品目は何もしない（I7。個数も変えない） |
| `removeFromShoppingList(entryId)` | `ok`、`entryNotFound` | `DELETE ... WHERE id = ? AND household_id = ?`。`bought` の行も消せる |
| `checkShoppingEntry(entryId, quantity, expiresOn, requestId)` | `ok` / `duplicate`（`items`）、`entryNotFound`、`alreadyBought` | 先に項目を1回読んで品目の ID を得る（なければ `entryNotFound`）。そのあと `restock` を `source: 'shopping'` と `entryId` つきで呼ぶ。lot の `INSERT ... SELECT` は、品目の条件に `EXISTS (SELECT 1 FROM shopping_list_entry WHERE id = entryId AND item_id = item.id AND state = 'open')` を足す。項目が `open` でなければ lot ができず、行の外部キーで batch ごと戻る。失敗のあと、`restock` が `requestId` のイベントがあれば `duplicate`、品目がなければ `itemNotFound`、項目が `open` でなければ `entryNotOpen` を返す。`checkShoppingEntry` は項目を読み直し、`bought` なら `alreadyBought`（409）、消えていたりアーカイブ済みの品目なら `entryNotFound`（404）にする。別の `requestId` で2人が同時に押しても、後の batch で項目が `bought` になっているので、補充は1回だけ |
| `changeItemStore(itemId, usualStoreId \| null)` | `ok`（`item`）、`notFound`、`storeNotFound` | `UPDATE item SET usual_store_id, updated_at WHERE id = ? AND household_id = ? AND archived_at IS NULL RETURNING`。`usual_store_id` は `(household_id, usual_store_id)` の複合外部キーなので、別の世帯の店は外部キーで失敗し、そのあと店を引き直して `storeNotFound` にする。名前や個数など、店以外は変えない |
| `restock`（変更） | `entryNotOpen` を足す（`entryId` を渡したときだけ） | lot と行の insert のあとに `UPDATE shopping_list_entry SET state = 'bought', bought_at = ?, event_id = ? WHERE household_id = ? AND item_id = ? AND state = 'open'` を足す（個数の SELECT の前）。`source` を問わず、補充した品目の `open` な項目は `bought` になる |

#### PR6 のルート

| メソッドとパス | access |
|---|---|
| `GET /api/shopping` | household（`caller-scoped`）。200 `{ entries, stores }`（`shoppingResponseSchema`）。`entries` は `open` の項目（`added_at` の昇順）のあとに、`bought_at` が今から24時間以内（ちょうど24時間を含む）の `bought` の項目（新しい順）を並べる（アーカイブ済みの品目を除く）。各行 `{ id, itemId, name, unit, quantity, itemQuantity, minQuantity, storeId, state, boughtAt, boughtBy }`。`boughtBy` は `bought` の項目を補充したユーザーの表示名で、`open` の項目と、イベントのない `bought` の項目は null（`stock_event` と `user` への LEFT JOIN）。`itemQuantity` は品目の今の個数。`stores` は世帯の店を `sort_order` 順。1回の D1 batch で3つのクエリ（`open`、`bought`、店）を読む |
| `PUT /api/items/:id/store` | household（`denial: (v) => '/api/items/' + v.itemId + '/store'`、`denialBody: { usualStoreId: v.storeId }`）。本文 `{ usualStoreId: StoreId \| null }`（`itemStoreRequestSchema`）。200 品目（`itemSchema`）。404 `not_found`（品目が世帯になく、またはアーカイブ済み）、404 `storeNotFound`（店が世帯にない）、400 本文が不正 |
| `POST /api/shopping` | household（`denial: () => '/api/shopping'`、`denialBody`）。本文 `{ lines: { itemId, quantity(1〜999) }[] }`、1〜100行、同じ品目の重複は 400。200 `{ itemIds }`。品目がなければ 404 `{ error: 'itemNotFound' }` |
| `DELETE /api/shopping/:id` | household（`denial: (v) => '/api/shopping/' + v.entryId`）。204。なければ 404 `{ error: 'entryNotFound' }` |
| `POST /api/shopping/:id/check` | household（`denial: (v) => '/api/shopping/' + v.entryId + '/check'`、`denialBody`）。本文 `{ requestId, quantity(1〜999), expiresOn }`。200 `{ items }`（restock と同じ）。404 `entryNotFound`、409 `alreadyBought` |

`GET /api/home` の `low` の各行と `GET /api/items/:id` に `onList: boolean`（同じ品目の `open` な項目があるか）を足した。`EXISTS` の副問い合わせで、I7 のインデックスから1行だけ引く。

要求と応答のスキーマは `src/shared/api.ts`（`addToShoppingRequestSchema`、`addToShoppingResponseSchema`、`checkShoppingRequestSchema`、`shoppingResponseSchema`、`shoppingErrorSchema`）。店ごとの分け方は `src/shared/shopping.ts` の `groupByStore`（店の `sort_order` 順に、項目のない店も含めてすべての店、そのあとに `usualStoreId` が null の項目の「店未設定」。「店未設定」は、項目があるか、店が1つでもあるときに出す）。`boughtLabel(boughtAt, boughtBy)` が「MM/DD 購入済・名前」を作る。

ステージング（品目200件、ロット約500件、リスト項目34件のうち5件が `bought`）で測った。

| API | p50 | p95 | `x-d1-rows-read` |
|---|---|---|---|
| `GET /api/shopping` | 184ms | 188ms | 233 |
| `GET /api/home`（PR6 の前は 311） | 174ms | 187ms | 327 |

`GET /api/home` は `low` の各行が `EXISTS` を1回ずつ引くので、読み取り行数が最低数のある品目のうち不足している件数ぶん増える（このデータで +16）。

リストに入れる個数の初期値は `listQuantity(quantity, minQuantity)` = `minQuantity` があれば `max(1, minQuantity - quantity)`、なければ 1（`src/shared/stock.ts`）。ホームの「リストに追加」、詳細の「買い物リストへ」、在庫一覧の複数選択の「買い物リストへ追加」が使う。

### AI の利用記録

月300円の上限を確かめるために、AI を呼ぶたびに1行書く。入力の文章やレシート画像は保存しない。

```ts
type AiUsage = {
	id: AiUsageId
	householdId: HouseholdId
	kind: 'text' | 'receipt' | 'transcribe' | 'expiry'
	model: string
	inputTokens: number
	outputTokens: number
	costMicroYen: number         // 呼んだ時点の単価で計算する
	createdAt: Instant
}
```

`ai_usage` 表（`migrations/0007_ai_usage.sql`）は `(household_id, created_at)` にインデックスを持つ。`POST /api/proposals/text`（`kind: 'text'`）と `GET /api/items/:id/expiry-estimate`（`kind: 'expiry'`）が、AI の呼び出しが返ったあとに必ず1行書く。応答が使えない形でも書く。呼び出しが例外で終わったとき（ネットワーク、タイムアウト、HTTP エラー）は書かない。ステージングの E2E 用の応答（`x-e2e-ai-reply`）は、`model` が `e2e-replay`、トークンと費用が 0 の行を書く。`costMicroYen` は `src/server/ai/model.ts` の単価と為替（155円/USD）で、`round(155 × (入力 × 0.10 + 出力 × 0.50))`。流れとデータの形は [proposals.md](proposals.md)。

## 不変条件

| # | 不変条件 | どこで守るか | どう確かめるか |
|---|---|---|---|
| I1 | ロットの `remaining` は負にならない | DB の `CHECK (remaining >= 0)`。ドメイン関数 `allocateConsumption` は、合計を超える消費を `insufficient_stock` で拒否する | property-based test。同時に − を送る結合テスト |
| I2 | − は期限が近いロットから減らす | `allocateConsumption(lots, quantity)` の純粋関数。並び順は `expiresOn` の昇順（null は最後）、次に `purchasedOn`、次に `createdAt` | property-based test |
| I3 | 在庫の数の正はロット。イベントはロットの変更と同じ D1 batch で書く | ドメイン関数が「ロットの変更」と「イベントの行」を1つの値で返し、リポジトリが1つの batch で書く | 品目ごとに `sum(delta) == sum(remaining)` を確かめるテストと、`scripts/check-ledger.ts` |
| I4 | 同じ操作を2回送っても1回分しか反映しない | `stock_event (household_id, request_id)` の一意制約 | 同じ `requestId` を2回送る結合テスト |
| I5 | 別の世帯のデータは見えず、変えられない | 世帯のデータを持つ表すべてに `household_id` を持たせる。複合外部キー `(household_id, item_id)` で、別の世帯の品目を指せないようにする。サーバーは世帯 ID をセッションから決め、リポジトリは `HouseholdScope` を受け取る関数だけを公開する | ルート一覧からテストを生成し、別の世帯のユーザーで全ルートを叩いて 404 を確かめる（下の「ルート一覧とアクセス区分」） |
| I6 | v1 では1人1世帯 | `membership.user_id` の一意制約。招待を受ける batch が失敗すると、招待の UPDATE も巻き戻る | 2つ目の世帯の招待を受けると 409 になり、招待が `pending` のまま別の人に使えるテスト |
| I7 | 1つの品目に、未購入のリスト項目は1つまで | `shopping_list_entry (household_id, item_id) WHERE state = 'open'` の部分一意インデックス。追加はすでにあれば何もしない | 2回追加しても1件のテスト |
| I8 | バーコードは世帯の中で一意 | `item (household_id, barcode) WHERE barcode IS NOT NULL` の部分一意インデックス | スキーマのテスト |
| I9 | 招待は1回だけ、期限内だけ使える | 受けるときに `state = 'pending' AND expires_at > now` を条件にした UPDATE | 期限切れ、使用済み、取り消し済みの各テスト |

### 2人が同時に更新したとき

詳しくは [ADR 0002](../adr/0002-stock-source-of-truth-and-concurrency.md) に書いた。要点は次のとおり。

- 個数の増減は差分で送る。A と B が同時に − を押すと、両方とも反映して2つ減る。これは2人が実際に1つずつ使ったときの結果と同じになる。
- サーバーは、ロットを読み、`allocateConsumption` で割り当て、`UPDATE lot SET remaining = remaining - ?` を batch で書く。読んでから書くまでのあいだに相手が先に減らして `CHECK` に違反したら、batch は全体が取り消される。サーバーは読み直して12回まで再試行し、読み直して足りなければ `insufficient_stock`、足りるのに競り負け続けたら `conflict` を返す。同じ品目の残り5に − を10本同時に送るテストでは、再試行が0回だと `conflict` が出て、3回なら20回の実行すべてで5本成功・5本 `insufficient_stock` になった（実測）。1品目に1個ずつ10ロットあって10本を同時に送ると、3回では6本が `conflict` になったため12回にした。20本同時は7本が `conflict` のまま（実測）。家族の数人の使い方では起きないと判断した（推測）。
- 品目の名前、カテゴリ、最低数などの編集は、後から書いたほうが勝つ。家族の数人で使う前提では、これで足りると判断した（推測）。
- 画面は、操作のあとと、タブを開き直したときに読み直す。v1 ではリアルタイムの同期は作らない。

## コマンド

画面の操作は、すべて次のどれかのコマンドになる。コマンドはサーバーのドメイン層にあり、1つのコマンドが1つの D1 batch になる。

| コマンド | 入力 | 変わるデータ | イベント |
|---|---|---|---|
| `createHousehold` | 世帯名 | Household、Membership(owner)、初期カテゴリ4件 | なし |
| `renameHousehold` | 世帯名 | Household | なし |
| `createInvitation` | なし | Invitation(pending) | なし |
| `acceptInvitation` | トークン | Invitation(accepted)、Membership(member) | なし |
| `revokeInvitation` | 招待の ID | Invitation(revoked) | なし |
| `createItem` / `updateItem` / `archiveItem` | 品目の項目 | Item | なし |
| `createCategory` / `renameCategory` / `deleteCategory` | 名前、移し先のカテゴリ | Category。消すときは品目を移し先に移す | なし |
| `createStore` / `renameStore` / `deleteStore` | 名前 | Store。消すときは品目の `usualStoreId` を null にする | なし |
| `restock` | 品目、個数、期限、購入日、source | Lot を1つ追加する。同じ品目の open なリスト項目を bought にする | `restock` の行を1つ |
| `consume` | 品目、`{ quantity }` か `{ all: true }`、source | 期限が近いロットから `remaining` を減らす | 減らしたロットごとに `consume` の行 |
| `adjustLot` | ロット、新しい残り個数と期限 | Lot | 個数が変わったときだけ `adjust` の行 |
| `addToShoppingList` | 品目の一覧、個数 | ShoppingListEntry(open)。すでにあれば何もしない | なし |
| `removeFromShoppingList` | 項目 | ShoppingListEntry を消す | なし |
| `checkShoppingEntry` | 項目、個数、期限 | `restock` と同じ。項目を bought にする | `restock` の行を1つ（source は `shopping`） |
| `applyProposal` | 確認画面で直したあとの案（新しい品目、補充、消費、リスト追加。外した項目は送らない） | 上のコマンドを1つの batch にまとめたもの | 補充と消費をまとめて1つのイベント（リスト追加だけでも1つ書く）。[proposals.md](proposals.md) |

`restock` のリスト連動は、文章入力・音声・レシートで同じに動く。要件はレシートについて書いているが、モックの確認画面では文章入力でも「買い物リストの『卵』を買ったにします」と出しているため、そろえた。

AI の案そのもの（確認画面で直している途中の内容）はサーバーに保存しない。クライアントが持ち、「反映」で `applyProposal` に送る。

### 求める値（保存しない）

| 値 | 求め方 |
|---|---|
| 品目の個数 | `sum(lot.remaining)` |
| 品目のいちばん近い期限 | `remaining > 0` のロットの `min(expiresOn)` |
| 期限が近いもの | `remaining > 0` かつ `expiresOn <= 今日 + 3日` のロット（3日は仮決め。期限切れも含む。期限なしは入らない。今日は `todayInTokyo`）。`GET /api/home` が求める |
| 最低数を下回った必需品 | `minQuantity != null` かつ 個数 `< minQuantity`（ロットのない品目は個数 0）。アーカイブ済みは入らない |
| リストに追加済み | 同じ品目の open なリスト項目がある |

## ルート一覧とアクセス区分

`src/server/routes/index.ts` が、すべてのルートを `{ method, path, access, handler }` の表として持つ。`access` は次の3つ。ルートの登録は表を回して行い、`access` に応じた確認は `routes/route.ts` の `guard` だけが行う。

| access | 確認 | ハンドラーが受け取るもの |
|---|---|---|
| `public` | なし | リクエスト |
| `user` | セッションがなければ 401 | `Principal` |
| `household` | セッションがなければ 401、世帯がなければ 404 | `HouseholdScope` |

表にない `/api/*` は 404。ログインの有無で応答は変えない。

`household` のルートは、`denial` を必ず書く。拒否テストは `denial` を使って別の世帯への呼び出しを作る。

- `denial: (victim) => path`。別の世帯のデータを指す呼び出しを作り、別の世帯のユーザーが呼ぶと 404 を返すことを確かめる。品目の ID などがパスに入るルートはこの形にする。本文を先に検査するルート（`PUT`、`PATCH`、`POST`）は、検査を通る本文を `denialBody: (victim) => body` で渡す。渡さないと 400 になって、404 を確かめられない。`POST /api/items` は、被害側のカテゴリを指す本文で呼び、404 `categoryNotFound` を確かめる。
- `denial: 'caller-scoped'`。パスに世帯のデータを指す値がなく、呼んだ人の世帯だけを返すルート（`GET /api/household`、`PATCH /api/household`、`POST /api/invitations`）。別の世帯のユーザーが呼んでも、その人自身の世帯の応答になり、別の世帯のデータが応答に入っていないことを確かめる。

どちらの形も、未ログインは 401、世帯のないユーザーは 404 になることを確かめる。生成の仕組み自体は、わざと漏らすルートを渡して検出できることを `test/denial.test.ts` で確かめている。

PR1 と PR2 の表。

| メソッドとパス | access |
|---|---|
| `GET /api/auth/google/login`、`GET /api/auth/google/callback` | public |
| `POST /api/auth/logout` | public |
| `POST /api/test/login`、`POST /api/test/invitations/expire` | public。`E2E_LOGIN_SECRET` が設定された環境だけ表に入る。ヘッダー `x-e2e-login-secret` が合わなければ 401（確認は `routes/testSecret.ts` に1つだけ）。`expire` は本文 `{ token }` の招待の `expires_at` を1秒前にする。E2E で期限切れを作るためだけに使う |
| `GET /api/me`、`POST /api/household` | user |
| `POST /api/invitations/:token/accept` | user。200 は `MeResponse`（`joined` と `alreadyInHousehold`）。別の世帯のメンバーは 409 `already_member`。使えない招待は `not_found` が 404、ほかは 409 で、本文は `{ error: 'invitation_unavailable', reason }` |
| `GET /api/household` | household（`caller-scoped`） |
| `PATCH /api/household` | household（`caller-scoped`）。本文 `{ name }`、1〜40文字。メンバーなら誰でも変えられる |
| `POST /api/invitations` | household（`caller-scoped`）。201 `{ id, url, expiresAt }` |
| `DELETE /api/invitations/:id` | household（`denial: (v) => '/api/invitations/' + v.invitationId`）。204、世帯の中になければ 404、使用済みなら 409 `invitation_used` |

拒否テストの `VictimIds` は `{ householdId, invitationId, categoryId, otherCategoryId, storeId, itemId, lotId, entryId }`。世帯 A が招待、店、品目を API で作り、その品目を `restock` してロットを作り、買い物リストに追加して `entryId` を作り、既定のカテゴリの先頭2つとあわせて被害側の値として渡す。`otherCategoryId` は、カテゴリを消すルートの `moveTo` に使う。

PR3 の表。

| メソッドとパス | access |
|---|---|
| `GET /api/inventory` | household（`caller-scoped`）。`InventoryResponse` |
| `POST /api/items` | household（`denial: () => '/api/items'`、`denialBody`）。201 `ItemDto`。カテゴリや店が世帯になければ 404 `categoryNotFound` / `storeNotFound` |
| `PUT /api/items/:id` | household（`denial: (v) => '/api/items/' + v.itemId`、`denialBody`）。200 `ItemDto`、世帯の中になければ 404 |
| `DELETE /api/items/:id` | household（`denial: (v) => '/api/items/' + v.itemId`）。アーカイブして 204、なければ 404 |
| `POST /api/categories`、`POST /api/stores` | household（`caller-scoped`、`denialBody`）。本文 `{ name }`、1〜30文字。201 |
| `PATCH /api/categories/:id`、`PATCH /api/stores/:id` | household（`denial: (v) => path`、`denialBody`）。本文 `{ name }`。なければ 404 |
| `DELETE /api/categories/:id?moveTo=<categoryId>` | household（`denial: (v) => '/api/categories/' + v.categoryId + '?moveTo=' + v.otherCategoryId`）。204。`moveTo` がないと 400、`moveTo` が自分自身か世帯にないと 400 `invalid_move_target`、対象がなければ 404 |
| `DELETE /api/stores/:id` | household（`denial: (v) => '/api/stores/' + v.storeId`）。204、なければ 404 |

PR8 の表。

| メソッドとパス | access |
|---|---|
| `POST /api/proposals/text` | household（`caller-scoped`、`denialBody`）。本文 `{ text }`（trim して1〜500字）。200 `ProposalResponse`（`{ operations, items }`、`src/shared/proposalApi.ts`）。AI の応答が案の形でない、または品目マスタにない `existing` の品目 ID を指していれば 422 `{ error: 'unparseable' }`（別の世帯の品目 ID も同じ）。AI の呼び出しが例外で終われば 502 `{ error: 'ai_unavailable' }`。在庫も買い物リストも変えない。ヘッダー `x-e2e-login-secret` が合うときだけ、ヘッダー `x-e2e-ai-reply`（UTF-8 の応答を base64 にした文字列）をそのまま応答に使い、OpenAI を呼ばない |
| `POST /api/proposals/apply` | household（`denial: () => '/api/proposals/apply'`、`denialBody`）。本文 `ApplyProposalRequest`（`{ requestId, source: 'text', newItems, operations }`、操作は1〜100件）。200 `{ items: [{ itemId, quantity }] }`（操作が指した品目の今の個数）。別の世帯の品目、アーカイブ済みの品目、別の世帯のカテゴリは 404 `{ error: 'itemNotFound' }`。足りなければ 409 `insufficient_stock`、競り負けが続けば 409 `conflict`。同じ `requestId` の再送は 200（個数は今の値） |
| `GET /api/ai-usage` | household（`caller-scoped`）。200 `{ calls, costMicroYen }`。Asia/Tokyo の月初から今までの、呼んだ世帯の `ai_usage` の合計 |
| `GET /api/items/:id/expiry-estimate` | household（`denial: (v) => '/api/items/' + v.itemId + '/expiry-estimate'`）。200 `{ expiresOn: LocalDate \| null, source: 'learned' \| 'ai' \| 'none' }`（`expiryEstimateResponseSchema`）。品目が世帯になく、またはアーカイブ済みなら 404 `not_found`。流れは [proposals.md](proposals.md) の「期限の初期値」 |

ステージングだけ、環境変数 `EXPOSE_D1_ROWS=1` で、レスポンスに `x-d1-rows-read`（その1リクエストで D1 が読んだ行数）が付く。`db/meter.ts` が D1 のバインディングを包んで数える。

## モジュール構成

1つのリポジトリ、1つの package にする。Worker と SPA は、`@cloudflare/vite-plugin` で1つの Worker にまとめてデプロイする。

```
src/shared/        型、zod スキーマ、ドメインの純粋関数（allocateConsumption など）。サーバーとブラウザの両方が import する
src/server/        Hono の Worker
  app.ts           ルート表から Hono を組み立てる（createApp）
  auth/            oidc.ts（Google、ID トークンの検証）、session.ts、token.ts（ランダムなトークンと SHA-256 の16進。セッションと招待が使う）、identity.ts（User と Identity の upsert）、scope.ts（HouseholdScope）
  db/schema.ts     Drizzle のスキーマ。DB の行の型はここから導く
  db/repo/         HouseholdScope を受け取るリポジトリ関数
  db/meter.ts      D1 の読み取り行数を数える（ステージングだけ）
  commands/        上の表のコマンド
  routes/          HTTP のルート。index.ts がルート表、route.ts が guard。入力を zod で解析してコマンドを呼ぶだけにする
  ai/              外部の AI API の呼び出し。model.ts（`AiClient` の型、モデル名と単価、`costMicroYen`）、openai.ts（Chat Completions を `fetch` で呼ぶ `AiClient`）、prompt.ts（文章の案と期限の推定のプロンプト。eval/ も同じものを読む）、proposeText.ts（品目マスタを読み、AI を呼び、`ai_usage` を書き、応答を `parseProposal` で読む）、estimateExpiry.ts（品目の日持ちから期限の初期値を返し、なければ AI に1回聞いて覚える）
src/web/           React の SPA
  screens/         モックの画面ごとに1つ
migrations/        drizzle-kit が出す SQL（番号は 0000 から）
test/              vitest。Workers のランタイムと D1 のローカルで動く
e2e/               Playwright
eval/              AI の評価スクリプト（[ai-eval.md](ai-eval.md)）。レシートの画像は .gitignore に入れる
scripts/           probe.ts（速さと D1 の読み取り行数。品目200件、ロット約500件を入れて測る）、check-ledger.ts（I3 の確認。品目ごとに sum(delta) と sum(remaining) を比べ、ずれがあれば列挙して exit 1）
```

ドメインの判断は `src/shared` と `src/server/commands` に集める。`routes` と `screens` には、条件分岐でドメインの判断を書かない。
