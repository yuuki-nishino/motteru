# 音声の試験（PR9）

ブラウザの音声認識と AI の文字起こしを比べるための、ステージングだけの画面と API。比べ方と結果は [ADR 0010](../adr/0010-voice-input.md)。PR10 で試験の画面と `/api/lab/*` を消す。

## API（`LAB_VOICE=1` のときだけ。`src/server/routes/lab.ts`）

| ルート | 中身 |
|---|---|
| `GET /api/lab/voice` | `{ enabled: true, model }`。画面が、ここが試験の環境かを確かめる |
| `POST /api/lab/transcribe?seconds=<n>` | 本文は録音そのもの（`audio/mp4`、`audio/webm` など。1 MB まで）。OpenAI の `/v1/audio/transcriptions`（`gpt-transcribe`、`languages[]=ja`）に送り、`{ text, ms }` を返す。`ai_usage` に `kind = 'transcribe'` を1行。費用は `seconds` × 単価（`src/server/ai/model.ts`）。モデルの失敗は 502 `ai_unavailable` で、`ai_usage` は書かない |
| `POST /api/lab/voice-results` | `{ results: VoiceResult[] }`（1〜4件）を `lab_voice_result` に入れる。`id` は端末が作る UUID で、同じ `id` は飛ばす（送り直しても二重に入らない）。`{ stored }` を返す |

3つとも世帯のアクセス（`access: 'household'`）。本番の設定では、どれも 404。`test/lab.test.ts` が、`LAB_VOICE` がないときの 404、`wrangler.jsonc` で `env.staging` だけが持つこと、他の世帯の拒否を確かめる。

## lab_voice_result

`migrations/0009_lab_voice_result.sql`。文ごと・やり方ごとに1行。

| 列 | 中身 |
|---|---|
| `id` | 端末が作る UUID |
| `household_id` | 世帯 |
| `sentence_id` | `eval/voice/sentences.json` の `s01`〜`s20`。`probe` は、その端末で使えない機能の記録 |
| `method` | `browser`（ブラウザの音声認識）か `ai`（文字起こし） |
| `mode` | `concurrent`（1回の発話を両方に）か `sequential`（2回読み） |
| `attempt` | 同じ文を読み直した回数。採点は端末・文・やり方ごとに最新の行 |
| `transcript` | 認識の結果（空もある） |
| `latency_ms` | 停止から文字になるまで |
| `audio_seconds` | 録音の長さ |
| `error` | `no-speech`、`audio-capture`、`empty_clip`、`http_502`、`conflict:…`（同時に取れなかった印）など |
| `user_agent`、`created_at` | 端末の判別と並び順 |

## 画面（`src/web/screens/lab/`）

- `capture.ts`：`startTake({ browser, clip })`。録音（MediaRecorder。iOS の Safari は `audio/mp4`）を先に開き、そのあと認識を始める。停止で両方を止める。25秒で自動で止まる。
- `VoiceLab.tsx`：1文ずつ大きく出し、「開始」「停止」。同時のときの結果が「片方だけ空」「認識がマイクのエラー」なら、同時には取れないと見なして `sequential` に切り替え、その文は読み直す。
- 送信は端末の `localStorage`（`voicelab.pending`）に積んでから送る。送れなかった行は、画面を開き直すと送り直す。進んだ文の番号も `localStorage` に持つ。
- 画面は `CLOUDFLARE_ENV=staging` のビルドにだけ入る（`vite.config.ts` の `define: __LAB_VOICE__`）。
