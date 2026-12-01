# 画面の操作とデータの変更

[モック](mockups/index.html) の各画面の操作を、[domain-model.md](domain-model.md) のコマンドに対応させる。「読むだけ」の行は、データを変えない。

## ホーム（home.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| 開く | 読むだけ | なし。期限が近いロットと、最低数を下回った必需品を求める | なし |
| 入力欄を押す | 読むだけ | なし。入力シートを開く | なし |
| 期限が近いものの行を押す | 読むだけ | なし。品目の詳細へ移る | なし |
| 必需品の「リストに追加」 | `addToShoppingList` | ShoppingListEntry(open) を1件。個数の初期値は `max(1, minQuantity - 個数)` | なし |
| 「追加済み」 | なし | 押せない表示。open な項目があるときに出す | なし |

## 在庫一覧（inventory.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| 検索、カテゴリで絞り込み、並び替え | 読むだけ | なし。v1 の品目数ならクライアントで絞り込む | なし |
| 行の ＋ | `restock`（個数1、期限なし、購入日は今日、source `manual`） | Lot を1つ追加 | `restock` |
| 行の − | `consume`（個数1、source `manual`） | 期限が近いロットの `remaining` を1減らす。個数が0のときは押せない | `consume` |
| 行を押す | 読むだけ | なし。品目の詳細へ移る | なし |
| 「選択」 | なし | 複数選択モードに入る。クライアントだけの状態 | なし |

＋ で作るロットの期限は「なし」にする（仮決め）。期限の推定は AI の評価 PR で決めたあと、ここにも使うかを決める。

## 在庫一覧の複数選択（inventory-select.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| 行を選ぶ、すべて選択、完了 | なし | クライアントだけの状態 | なし |
| 「数を0にする」 | 選んだ品目ごとに `consume { all: true }` を1つの batch で | 選んだ品目のロットの `remaining` をすべて0にする | 1つのイベントに、減らしたロットごとの `consume` 行 |
| 「買い物リストへ追加」 | `addToShoppingList`（選んだ品目） | 品目ごとに ShoppingListEntry(open)。すでにあるものは何もしない | なし |

## 品目の詳細（item-detail.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| ＋ ／ − | 在庫一覧の ＋ ／ − と同じ | 同じ | 同じ |
| ロットの行で個数や期限を直す | `adjustLot` | Lot | 個数が変わったときだけ `adjust` |
| 「編集」でカテゴリ・最低数・普段買う店・名前・単位を変える | `updateItem` | Item | なし |
| 「使い切った」 | `consume { all: true }` | その品目のロットをすべて0にする | `consume` |
| 「買い物リストへ」 | `addToShoppingList` | ShoppingListEntry(open) | なし |

## 買い物リスト（shopping.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| 「店ごと」と「まとめて」を切り替える | 読むだけ | なし。店ごとは `item.usualStoreId` で分け、null は「店未設定」にまとめる | なし |
| 行のチェック | なし | 補充の確認シートを開く。まだデータは変えない | なし |
| 行を外す（左にスワイプなど。見た目は試作で決める） | `removeFromShoppingList` | ShoppingListEntry を消す | なし |

## 買った → 補充の確認（shopping-check.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| 開く | 読むだけ | なし。個数の初期値はリスト項目の個数。期限の初期値は推定値（AI の PR までは空欄） | なし |
| 「補充する」 | `checkShoppingEntry` | Lot を1つ追加し、リスト項目を bought にする | `restock`（source `shopping`） |
| 「やめる」 | なし | なし | なし |

## 入力（input.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| 文章を書いて「案を作る」 | `POST /api/proposals/text`（コマンドではない） | AiUsage を1行。案はクライアントに返すだけで保存しない | なし |
| マイクで話す | 文字起こし（やり方は AI の PR で決める） | AI の文字起こしを使うなら AiUsage を1行。文字は入力欄に入れるだけ | なし |
| 「レシートを撮る」 | `POST /api/proposals/receipt` | AiUsage を1行。画像は解析のあとに捨てる | なし |

## AI の案の確認（confirm.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| 1件ずつ直す、外す、品目を当てはめ直す | なし | クライアントが持つ案だけ | なし |
| 新しい品目の名前・カテゴリ・期限を直す | なし | クライアントが持つ案だけ | なし |
| 必需品の使い切りに出る「入れる」 | なし | 案に「リスト追加」を1件足す | なし |
| レシートの「補充済み」の行を外す | なし | 案から外す | なし |
| 「n件を反映」 | `applyProposal` | 新しい品目を作り、補充はロットの追加、消費はロットの減算、リスト追加は ShoppingListEntry(open)。補充した品目の open なリスト項目は bought にする | 補充と消費をまとめて1つのイベント（source は `text`、`voice`、`receipt` のどれか） |
| 「やめる」 | なし | 案を捨てる | なし |

## 設定（settings.html）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| 「メンバーを招待」 | `createInvitation` | Invitation(pending)。リンクを共有シートで渡す | なし |
| 招待リンクを開いてログインする | `acceptInvitation` | Invitation(accepted)、Membership(member) | なし |
| 世帯名を変える | `renameHousehold` | Household | なし |
| カテゴリの追加・編集 | `createCategory`、`renameCategory`、`deleteCategory` | Category。消すときは移し先を選ばせる | なし |
| 店の追加・編集 | `createStore`、`renameStore`、`deleteStore` | Store。消すと、その店の品目は「店未設定」になる | なし |
| 「ログアウト」 | セッションを消す | Session | なし |

## 初めてログインしたとき（モックにない画面）

| 操作 | コマンド | 変わるデータ | イベント |
|---|---|---|---|
| Google でログインする | OIDC のコールバック | User と Identity がなければ作る。Session を作る | なし |
| 世帯がなければ世帯名を入れる | `createHousehold` | Household、Membership(owner)、初期カテゴリ4件 | なし |
