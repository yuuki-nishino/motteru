# 開発の進め方

このリポジトリでは pstack を使い、次の順で進める。各段階の成果物ができてから次へ進む。
Claude Code では pstack のスキルを `/pstack:<name>` と書く。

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

- 計画ファイルには、PRごとのセクション、依存関係、各PRで触るファイル、検証方法を書く。
- 型・モジュール構成・データの形は `architect` で決める。実験で答えが出る迷いどころは prototype で決める。
- 複数案を比べたいときは `/pstack:arena` を使う。
- 計画を渡したら止まる。ユーザーが go と言うまで実装しない。

## 3. 実装

計画のPRを1つずつ実装する。

```
/pstack:poteto-mode 計画の PR<n> を実装して検証まで
```

- feature プレイブックに従う。設計はメインのエージェントが握り、コードを書く作業は `pstack:poteto-agent` に任せる。
- 小さな単位で、実装・検証・コミットを繰り返す。
- バグ修正は `/pstack:tdd` で、失敗するテストを先に書く。

## 4. テストと検証

テストが通るだけでは検証済みにしない。実際にアプリを動かして確認する。

- `/pstack:interrogate`：複数のモデルに diff を壊しに行かせ、実際に再現できた指摘だけを残す
- `/pstack:create-verification-skill`：このアプリ専用の検証手順をスキルにする
- `/pstack:no-comments`、`/pstack:unslop`：レビュー前の仕上げ

迷ったら `/pstack:poteto-help <質問>` で聞く。
