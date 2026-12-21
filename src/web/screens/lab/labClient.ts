import { type TranscribeResponse, type VoiceResult, labVoiceStatusSchema, transcribeResponseSchema } from '../../../shared/labApi'

export type LabStatus = { kind: 'enabled'; model: string } | { kind: 'off' } | { kind: 'unauthenticated' }

export async function fetchLabStatus(): Promise<LabStatus> {
	const res = await fetch('/api/lab/voice')
	if (res.status === 401) return { kind: 'unauthenticated' }
	if (!res.ok) return { kind: 'off' }
	return { kind: 'enabled', model: labVoiceStatusSchema.parse(await res.json()).model }
}

export type TranscribeOutcome = { kind: 'ok'; reply: TranscribeResponse } | { kind: 'failed'; error: string }

export async function transcribe(blob: Blob, seconds: number): Promise<TranscribeOutcome> {
	try {
		const res = await fetch(`/api/lab/transcribe?seconds=${seconds.toFixed(2)}`, {
			method: 'POST',
			headers: { 'content-type': blob.type || 'audio/mp4' },
			body: blob,
		})
		if (!res.ok) return { kind: 'failed', error: `http_${res.status}` }
		return { kind: 'ok', reply: transcribeResponseSchema.parse(await res.json()) }
	} catch {
		return { kind: 'failed', error: 'network' }
	}
}

export async function saveResults(results: readonly VoiceResult[]): Promise<boolean> {
	try {
		const res = await fetch('/api/lab/voice-results', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ results }),
		})
		return res.ok
	} catch {
		return false
	}
}
