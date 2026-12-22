# 音声入力（PR10）

入力欄の右下にある、緑の「話す」ボタン。ブラウザの音声認識（Web Speech API）で、話した内容を入力欄に文字で入れる。なぜブラウザの音声認識かは [ADR 0010](../adr/0010-voice-input.md)。サーバーには何も送らず、AiUsage も書かない。

## モジュール（`src/web/voice/`）

| ファイル | 中身 |
|---|---|
| `mic.ts` | DOM に触れない部分。`MicState`、認識を差し替える口 `SpeechRecognizer`、`createMicController`、エラーの分類、文字の足し方 `appendSpoken`。単体テスト（`test/voice-mic.test.ts`）はここを偽の認識で動かす |
| `browserRecognizer.ts` | `SpeechRecognition ?? webkitSpeechRecognition` を `SpeechRecognizer` に包む。どちらもないブラウザでは `null` |
| `useVoiceInput.ts` | React から使う。`null` のとき `supported` が false で、`InputSheet` はマイクのボタンを出さない。シートを閉じる（アンマウント）と止める |

ネイティブ化（Capacitor）で置き換えるのは `browserRecognizer.ts` だけ。

## 状態

```ts
type MicState =
	| { kind: 'idle' }
	| { kind: 'starting' }
	| { kind: 'listening'; interim: string }
	| { kind: 'error'; error: 'denied' | 'unavailable' | 'no-speech' | 'other' }
```

- 押す：`idle` と `error` では始める（`starting`）。`starting` と `listening` では止める。
- `onStart` で `listening`。`onResult` のたびに `interim` を、その回の聞き取り全体で置き換える。
- 認識が終わる（止めた、話し終えた）と `idle` に戻り、聞き取った文字を1回だけ渡す。途中の文字は入力欄に入れない。
- 認識が終わる（`onend`、エラー）たびに、その回の認識を `abort()` して手放す。iOS の Safari は `onend` のあともマイクを離さないことがあるため。アダプターは終わった認識の手続きを外し、`abort()` が投げても無視する。
- エラーは `error` のまま残り、文字は渡さない。次に押すと、やり直す。

エラーの分類は `classifyRecognitionError`。

| ブラウザのエラー | 状態 | 見せること |
|---|---|---|
| `not-allowed` | `denied` | マイクか音声認識の許可のしかた |
| `service-not-allowed` | `unavailable` | iPhone の設定 → 一般 → キーボード で『音声入力』をオンにする |
| `no-speech` | `no-speech` | 声が聞こえなかった。もう一度押す |
| `aborted` | 出さない | こちらが止めた |
| そのほか、`start()` が投げたとき | `other` | 聞き取れなかった。マイクを使うほかのアプリを確かめる |

設定は PR9 で iPhone の Safari で動いた形：`lang = 'ja-JP'`、`continuous = false`、`interimResults = true`。1回押すと1回の発話で終わる。

## 入力欄への足し方（`appendSpoken`）

- 入力欄が空なら、そのまま入れる。
- 文章が「。」「、」「！」「？」か空白・改行で終わっていれば、そのままつなぐ。そうでなければ「。」をはさむ。iOS の認識は句読点を入れず、区切らずにつなぐと「卵を買った牛乳を使い切った」になって、AI が操作を分けにくい。日本語の文は空白で区切らないので、「。」にした。
- 500 文字（`MAX_PROPOSAL_TEXT`）を超える分は切って、「500文字までなので、話した文字は途中で切りました」と出す。
- 反映の `source` は、音声で入れた文字も `text`。入力欄で直して送るので、文章と区別しない。

## 画面（`InputSheet`）

- 「話す」ボタンは入力欄の中の右下（右・下から10px）に重ねる、高さ44px の緑の丸いボタン（マイクの絵と「話す」）。文字が隠れないよう、入力欄の下に60px の余白を取る。下の操作の行は「AIに伝える」だけが全幅を使う。聞いている間は赤になり、止めるの四角と「止める」を出す。ラベルは「音声で入力」「音声入力を止める」。
- 聞いている間は、「聞いています」と、途中の文字を入力欄の下に出す。入力欄は書き換えられる。
- 聞いている間は「AIに伝える」を押せない。話し終えても、自動では押さない。
