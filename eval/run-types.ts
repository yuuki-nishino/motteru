import type { ExpiryScore, ReceiptScore, TextScore } from './score'

// このファイルは純粋に保つ（tsconfig.worker.json でも型検査される）。

export type Suite = 'text' | 'receipt' | 'expiry'

export type CallRecord = {
	suite: Suite
	caseId: string
	ok: boolean
	error?: string
	inputTokens: number
	outputTokens: number
	ms: number
	costUsd: number
}

export type Failure = { suite: Suite; caseId: string; expected: string; got: string }

export type RunResult = {
	text: TextScore[]
	receipt: ReceiptScore[]
	expiry: ExpiryScore[]
	calls: CallRecord[]
	failures: Failure[]
}
