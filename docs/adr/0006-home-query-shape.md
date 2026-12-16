# 0006. ホームの読み取りを、品目ごとの合計1回と部分インデックスで絞る

- 状態：採用
- 日付：2026-12-16

## 決めたこと

- `GET /api/home` の `expiring` は、上位50行の `nearest` を作ってから、その行の品目ごとに1回だけ `remaining` の合計を求める（`GROUP BY item_id` した `quantities` と結ぶ）。行ごとに合計を数える副問い合わせはやめる。
- `lot` に部分インデックス `lot_household_expiry_open (household_id, expires_on, id, item_id, remaining) WHERE remaining > 0 AND expires_on IS NOT NULL` を足す。期限の近いロットを、世帯の全ロットを読まずに、`expires_on` の範囲で引く。`id` と `item_id` と `remaining` まで持つので、`lot` の表を読まずに済む。
- `item` に部分インデックス `item_household_essential (household_id, id, name, unit, min_quantity) WHERE min_quantity IS NOT NULL AND archived_at IS NULL` を足す。最低数のない品目とアーカイブ済みの品目を読まない。
- `low` は、最低数のある品目ごとの合計を `lot_household_item_open` で求める。`quantity < minQuantity` の絞り込みはアプリ側で行う。
- `item` に個数の列は持たない（[ADR 0002](0002-stock-source-of-truth-and-concurrency.md)）。レスポンスの形、並び順、50行の上限は変えない。マイグレーションは `0005_home_indexes.sql`。

## なぜ

PR5 のレビューで、ロット500件のとき `GET /api/home` が基準（読み取り 1,500行以下）を超えると指摘された。測ると、品目1件にロットが500件あるとき 27,005行だった。次の3つが原因。

1. `itemQuantity` が、返す50行のそれぞれで、その品目の `remaining > 0` のロットをすべて読んでいた。50行が同じ品目なら、同じ合計を50回読む。
2. 期限の近いロットを引くインデックスがなく、世帯の `remaining > 0` のロットをすべて読んでいた。
3. `low` が、最低数のない品目も読んでいた。

## 比べた案

測定は、手元の D1（miniflare）で、ロットを500件入れた世帯に対する `x-d1-rows-read`（1回）。形は `test/home-rows.test.ts` にある。「変更前」は PR5 のクエリとインデックス（レビューでの計測）、「インデックスだけ」は PR5 のクエリに案Aの2つのインデックスだけを足した場合、「採用」は今回の形。

| 形 | 変更前 | インデックスだけ | 採用 |
|---|---|---|---|
| D2：品目1件、すべて3日以内、最低数なし | 計測なし | 25,508 | 1,208 |
| L：品目20件、1割が3日以内、最低数なし | 1,924 | 1,475 | 434 |
| E：品目50件、すべて3日以内、最低数なし | 2,101 | 1,104 | 933 |
| H：品目100件、3日以内なし、最低数なし | 計測なし | 106 | 7 |
| I：品目200件、すべて3日以内、最低数なし | 1,863 | 866 | 965 |
| J：品目200件、1割が3日以内、最低数なし | 計測なし | 535 | 491 |
| K：品目200件、1割が3日以内、すべて最低数あり | 1,683 | 1,231 | 1,391 |
| D：品目1件、すべて3日以内、最低数あり | 27,005 | 26,008 | 1,709 |
| A：品目200件、すべて3日以内、すべて最低数あり | 2,562 | 1,564 | 1,864 |
| B：品目500件、すべて3日以内、すべて最低数あり | 3,103 | 2,106 | 2,404 |
| C：品目500件、3日以内なし、すべて最低数あり | 2,004 | 1,505 | 1,506 |
| F：品目500件、期限なし、すべて最低数あり | 2,004 | 1,505 | 1,506 |
| G：品目500件、すべて3日以内、250件アーカイブ、すべて最低数あり | 2,353 | 1,518 | 1,572 |

### 案A：品目ごとに合計を1回求め、部分インデックスを2つ足す（採用）

- 合計を読む行数が「返す品目のロット数の合計」に収まる。1品目にロットが多い形（D2、L）で、行ごとに数える方式と桁が変わる。
- 基準を満たすのは D2、L、E、H、I、J、K。基準を超えるのは D、A、B、C、F、G。
- 受け入れる：品目がばらける形（A、B、I、K、G）では、行ごとに数える方式にインデックスだけを足した場合より、読み取りが 100〜300行多い。`nearest` を一時表にして、`GROUP BY` と結合のために何度か読み直すため（推測。`EXPLAIN QUERY PLAN` で `MATERIALIZE nearest`、`MATERIALIZE quantities`、`SCAN nearest` が2回、`SEARCH quantities USING AUTOMATIC COVERING INDEX` を確認した）。品目ごとに1回の保証（最悪でも、ロットの数に比例する）を取った。
- 受け入れる：`low` は `HAVING` や外側の `WHERE` に書くと、合計の副問い合わせが2回走り、読み取りが 1,499行から 2,498行に増えた（品目500件、ロット500件）。そのため、絞り込みはアプリ側で行い、SQL は最低数のある品目をすべて返す。最低数のある品目が多いと、返す行も増える。
- 受け入れる：`GET /api/home` は、1つの D1 batch の中の1つの SQL に `WITH` を使う。Drizzle の `$with` は列名の修飾を落とすので、`nearest.item_id` のように、表名をつけた文字列で書いた。

`EXPLAIN QUERY PLAN` の要点（品目500件、ロット500件）。

- `nearest`：`SEARCH lot USING COVERING INDEX lot_household_expiry_open (household_id=? AND expires_on>? AND expires_on<?)`、`SEARCH item USING INDEX item_householdId_id_unique (household_id=? AND id=?)`、`USE TEMP B-TREE FOR LAST 2 TERMS OF ORDER BY`。
- `quantities`：`SCAN nearest`、`USE TEMP B-TREE FOR GROUP BY`、`CORRELATED SCALAR SUBQUERY`、`SEARCH sibling USING COVERING INDEX lot_household_item_open (household_id=? AND item_id=?)`。
- `low`：`SEARCH item USING INDEX item_household_essential (household_id=?)`、`SEARCH open_lot USING COVERING INDEX lot_household_item_open (household_id=? AND item_id=?)`。

### 案B：`item` に個数の列を持つ（不採用）

読み取りは最も軽く、`low` は `item` だけで済む。しかし、ロットとの二重管理になる。[ADR 0002](0002-stock-source-of-truth-and-concurrency.md) で「個数の正はロット」と決めたことと、台帳の検証（`sum(delta) == sum(remaining)`）が複雑になる。ADR 0004 の案Cでも同じ理由で見送った。基準を超える形が、最低数のある品目が200件以上ある極端な形に限られるので、足さない。

### 案C：合計を行ごとに数えたまま、インデックスだけ足す（不採用）

ばらけた形では最も安い（表の「インデックスだけ」）。しかし、1品目にロットが多い形で 25,508行まで増える。期限切れが重なった品目（牛乳を毎日買うなど）で起きうる形なので、最悪の読み取りを抑える案Aを選んだ。

### 案D：`low` の合計を、最低数の分のロットだけ読む（不採用）

`remaining >= 1` なので、最低数の個数のロットを読めば、足りているかどうかはわかる。品目1件にロット500件の形（D）では `low` が 501行から 7行になる。しかし、副問い合わせを1段足すので、品目1件あたり1行増える（品目200件で +200行、K が 1,391行から約1,590行）。ふつうの形を悪くするので見送った。

### 案E：返す50行を取る前に、50番目の期限の日で絞る（不採用）

`ORDER BY expires_on, name` で `LIMIT 50` のとき、SQLite は期限が同じ日のロットだけを並べ替え、50行そろった日で読むのをやめる。期限の日で絞る副問い合わせを足しても、読み取りは変わらず、副問い合わせ分（約100行）だけ増えた。

## この判断で受け入れること

極端な形で 1,500行を超えるのを受け入れることは、ユーザーが決めた（2026-12-16）。

- 次の形は 1,500行を超える。最低数のある品目が200件以上ある（A、B、C、F、G）か、1品目にロットが500件あり、最低数もある（D）。`low` が「最低数のある品目数 × 2 + そのロット数」を読むので、`item` に個数を持たない限り、これより下がらない。v1 の目安（品目200件、ロット約500件、最低数は一部の品目）では基準を満たす（K、J、I、E）。基準を超える形が実際に出たら、`item` に個数の列を持つ案B を、ADR 0002 を変えて決め直す。
- 期限が同じ日のロットが500件あるとき、`nearest` は 1,500行を読む（同じ日のロットを3回ずつ読む）。計測はしていない（推測）。
- p95 は手元では測っていない。ステージングで `npm run probe` を取り直す。
