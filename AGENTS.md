# 開発の進め方

このリポジトリでは pstack を使い、次の順で進める。各段階の成果物ができてから次へ進む。
Claude Code と Codex のどちらで作業してもこのルールに従う。成果物はリポジトリに置き、どちらのツールからも続きを引き継げるようにする。

## docs の構成

| 場所 | 中身 | 書く段階 |
|---|---|---|
| `docs/requirements.md` | 要件。何を作るか | 1. 要件定義（grill-me） |
| `docs/design/` | 今のアーキテクチャ、型、モジュール構成、データの形。実装に合わせて更新し続ける | 2. 設計、3. 実装 |
| `docs/adr/` | 設計判断の記録。なぜそう決めたか。`NNNN-<題>.md` で連番、書いたら書き換えない | 2. 設計、3. 実装 |
| `docs/plans/` | PR単位の計画。`<機能名>.md` | 2. 設計 |
| `docs/developer/` | セットアップや開発手順 | 随時 |

## スキルの呼び方

| | Claude Code | Codex |
|---|---|---|
| このリポジトリのスキル | `/grill-me` | `$grill-me` |
| pstack のスキル | `/pstack:<name>` | `$<name>` |

以下では Claude Code の書き方で書く。Codex では表のとおりに読み替える。

## 1. 要件定義

まず `/grill-me <ざっくりした説明>` で要件を固める。
grill-me は pstack の reframe を実行してから、質問攻めにして `docs/requirements.md` に書き出す。
`docs/requirements.md` があれば、`/grill-me` だけで続きから再開できる。

ほかに使えるスキル：

| スキル | 使う場面 |
|---|---|
| `/pstack:reframe` | 作りたいものをまだうまく言葉にできないとき |
| `/pstack:in-your-own-words` | ゴールと課題をエージェントに復唱させて確認したいとき |
| `/pstack:sharpen` | 依頼文を深掘りしたいとき。実験で決まることと、プロダクト判断・好みを分けてくれる |

プロダクト判断や好みの問題はユーザーが決める。エージェントが勝手に決めない。

## 2. 設計

`docs/requirements.md` を `/pstack:sharpen` で依頼文にしてから `/pstack:poteto-mode` に渡し、「計画だけ、実装はしない」と伝えて multi-phase plan プレイブックを使う。

```
/pstack:poteto-mode <要件>。これをPR単位のマルチフェーズ計画にして。実装はまだしないで。
```

- 計画は `docs/plans/<機能名>.md` に置く。PRごとのセクション、依存関係、各PRで触るファイル、検証方法を書く。
- 型・モジュール構成・データの形は `architect` で決め、`docs/design/` に書く。計画からはそこを参照する。実験で答えが出る迷いどころは prototype で決める。
- 案を比べて決めたことは `docs/adr/` に残す。選ばなかった案と理由も書く。
- 複数案を比べたいときは `/pstack:arena` を使う。
- 計画を渡したら止まる。ユーザーが go と言うまで実装しない。

## 3. 実装

計画のPRを1つずつ実装する。どのPRを誰が担当するかは、着手前に決めて計画ファイルに書く。

```
/pstack:poteto-mode 計画の PR<n> を実装して検証まで
```

- feature プレイブックに従う。設計はメインのエージェントが握り、コードを書く作業はサブエージェントに任せる（Claude Code では `pstack:poteto-agent`）。
- 小さな単位で、実装・検証・コミットを繰り返す。
- バグ修正は `/pstack:tdd` で、失敗するテストを先に書く。
- 実装中に設計が変わったら、同じPRで `docs/design/` を直す。判断を伴う変更なら `docs/adr/` にも残す。

## 4. テストと検証

テストが通るだけでは検証済みにしない。実際にアプリを動かして確認する。

- `/pstack:interrogate`：複数のモデルに diff を壊しに行かせ、実際に再現できた指摘だけを残す
- `/pstack:create-verification-skill`：このアプリ専用の検証手順をスキルにする
- `/pstack:no-comments`、`/pstack:unslop`：レビュー前の仕上げ

迷ったら `/pstack:poteto-help <質問>` で聞く。

## Codex の準備

pstack には Codex 用の配布物がないので、Cursor 版のスキルを `~/.agents/skills` にリンクして使う。

```sh
git clone https://github.com/cursor/plugins ~/src/cursor-plugins
mkdir -p ~/.agents/skills
for d in ~/src/cursor-plugins/pstack/skills/*/; do ln -s "$d" ~/.agents/skills/; done
```

更新するときは `git -C ~/src/cursor-plugins pull` を実行する。

Codex で動かすときの注意：

- Cursor や Claude Code にしかない機能（bugbot、automations、`setup-pstack` のモデル設定など）が必要な手順は、一行断ってから飛ばす。
- `arena` と `interrogate` は複数モデルを並べて使う前提なので、Codex では弱くなる。PR のレビューは Claude Code 側で `/pstack:interrogate` を実行する。
