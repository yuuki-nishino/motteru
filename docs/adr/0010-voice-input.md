# 0010. 音声を文字にするやり方（ブラウザの音声認識か、AI の文字起こしか）

- 状態：提案中（評価の結果を見て、ユーザーが決める）
- 日付：2026-12-18

計画（`docs/plans/motteru-v1.md`）では ADR 0004 と書いていたが、0004 は別の判断（[品目の個数をロットの部分インデックスから読む](0004-lot-open-index.md)）で使い済みなので、連番の次の 0010 にした。

## 決めること

入力欄の音声入力（PR10）で、話した内容を文字にするやり方を1つ選ぶ。

- 案A：ブラウザの音声認識（Web Speech API の `webkitSpeechRecognition`）。費用はかからず、話している間に途中の文字が出せる。
- 案B：端末で録音し、OpenAI の文字起こしに送る。

対象の端末は、iPhone の Safari だけ。Android の Chrome は、端末がないので評価しない（計画の PR9 で外した）。

## 比べ方

ステージングの `/lab/voice`（PR9 で作った試験の画面）を、iPhone の Safari で開いて、`eval/voice/sentences.json` の20文を読み上げる。買った、使い切った、リストに追加、数、カタカナの商品名、料理の名前を含む文を、新しく書いた。

- 取り方：1回の発話をブラウザの認識と録音の両方に渡す（同時）。同時に取れないときは、画面が「2回読む」に切り替える。同じ文を2回読み、1回ずつ別のやり方に渡す。どちらで取ったかは行に残る（`mode`）。
- 結果は、1文・1やり方ごとに `lab_voice_result`（ステージングの D1）に入る。
- 採点は `npm run eval:voice`。やり方ごとに CER、文字になるまでの p95、失敗の数、1分あたりと月の費用を `eval/reports/<日付>-<時刻>-voice.md` に出す。
- CER は、誤りの文字数の合計 ÷ 正解の文字数の合計。正規化は `eval/voice/score.ts` の `normalize`（NFKC、漢数字を算用数字に、句読点・記号・空白を消す。かなと漢字の違いは直さない）。ブラウザも AI も正解も同じ規則を通す。
- 時間：ブラウザは、停止を押した（または発話が終わった）時点から最終の認識結果まで。AI は、停止を押してから文字起こしが返るまで（アップロードを含む）。
- 費用の見積もり：1日5回、1回10秒、30日で 25 分。

### AI のモデル

`gpt-transcribe`。1分あたり 0.0045 USD（約 0.70 円、155 円/USD）。2026-12-18 に OpenAI の料金ページ <https://developers.openai.com/api/docs/pricing> で確かめた。25 分で月約 17 円。

- `gpt-4o-mini-transcribe` は 0.003 USD/分で安いが、`whisper-1`、`gpt-4o-transcribe` とともに 2027-02-26 に止まる（<https://developers.openai.com/api/docs/guides/speech-to-text>）。PR10 の本番に入れるには寿命が短いので選ばない。
- ステージングで日本語の短い文を `gpt-transcribe` に通すと、正しく文字になった（言語のヒントは `languages: ["ja"]`）。録音が1〜2秒のとき、返るまで約 0.8〜2.0 秒だった（PC の Chromium からステージングへ、7回）。iPhone の値は PR9 の結果に入る。
- 使用量は `ai_usage`（`kind = 'transcribe'`）に1回1行。費用は録音の秒数 × 単価で数える。

## iPhone の Safari で同時に取れるか（調べたこと）

結論は「分からない。動くかもしれないが、動かない前提で2回読むに落とせるようにした」。同時に録音と音声認識を動かして確かめた報告は見つからなかった。

- iOS の Safari は、マイクを同時に1つの取り込みしか持てない。2つ目の `getUserMedia` は、先の取り込みを止めることがある（[WebKit 180748](https://bugs.webkit.org/show_bug.cgi?id=180748)、2019 年に修正済みだが、割り込み処理の不具合が根だった）。`getUserMedia` は、オーディオセッションを play-and-record に切り替えると、WebKit のバグ報告のひとつに書かれている（出典の番号は控えていない）。
- 音声認識と音声再生を繰り返すと、1周目で壊れるという開発者の投稿がある。オーディオセッションの競合が疑われている。
- `webkitSpeechRecognition` は iOS 14.5 以降の Safari にある。Apple の音声認識を使うので、Siri か音声入力が有効でないと `service-not-allowed` になる（[WebKit 225298](https://bugs.webkit.org/show_bug.cgi?id=225298)）。
- 画面は、録音を先に開いてから認識を始める。認識が `audio-capture` などのエラーを返したり、片方だけが空だったりしたら、同時には取れないと見なし、以降を「2回読む」にする（同時に取った行には `conflict:` の印が付く）。
- 結果の表の「同時に取れたか」に、同時の行数と、エラーの種類が出る。

## ネイティブ化（Capacitor）の見込み

- WKWebView でも `webkitSpeechRecognition` は `window` にあるが、そのままでは使えない。Web Speech API は Safari にだけ有効で、Safari 以外の WKWebView では有効でない（[WebKit 239816](https://bugs.webkit.org/show_bug.cgi?id=239816)）。このバグは WORKSFORME で閉じられた。WebKit は Apple の Speech フレームワークを使うので、アプリの Info.plist に `NSSpeechRecognitionUsageDescription` がないと、許可の確認が出せずに `service-not-allowed` になる。キーを足せば動く、というのが WebKit の担当者の説明。ただし機能の検出（`'webkitSpeechRecognition' in window`）は、動かなくても真になる。
- 確実なのは、ネイティブのプラグイン。`@capacitor-community/speech-recognition` は iOS の `SFSpeechRecognizer` を使い、途中結果（`partialResults`）と言語の指定ができる。Info.plist に `NSSpeechRecognitionUsageDescription` と `NSMicrophoneUsageDescription` を足す。`@capgo/capacitor-speech-recognition` は iOS 26 以降で Apple の `SpeechAnalyzer` を使う。Capawesome の版は有料（Insiders）。どれも、どの Capacitor のバージョンに対応するかは、PR10 で入れる前に確かめる。
- AI の文字起こしを選ぶ場合は、ネイティブ化しても同じ録音の流れでよい。WKWebView の `getUserMedia` は、Info.plist の `NSMicrophoneUsageDescription` があれば使える見込み（確かめていない）。
- 見込み：案Aを選んでも、ネイティブ化のときに、プラグインへ置き換える道がある。置き換えるのは入力欄の音声の部分（`src/web/voice/`）だけで、案を作る流れ（PR8）は変わらない。

## 評価の結果

（iPhone で20文を読んだあとに、`npm run eval:voice -- --only iPhone` の結果の表をここに貼る。）

## 決定

（ユーザーが決める。案A、案B、または片方を主にして片方を補う、のどれか。）

## この判断で受け入れること

（決定のあとに書く。）
