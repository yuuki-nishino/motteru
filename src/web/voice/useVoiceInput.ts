import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { browserSpeechRecognizer } from './browserRecognizer'
import { type MicState, createMicController } from './mic'

// 音声認識がないブラウザでは supported が false。マイクのボタンを出さない。
export function useVoiceInput(onSpoken: (text: string) => void) {
	const recognizer = useMemo(() => browserSpeechRecognizer(), [])
	const [state, setState] = useState<MicState>({ kind: 'idle' })
	const spoken = useRef(onSpoken)
	spoken.current = onSpoken

	const controller = useMemo(
		() => (recognizer ? createMicController(recognizer, setState, (text) => spoken.current(text)) : null),
		[recognizer],
	)
	// シートを閉じると、止めて、文字は入れない。
	useEffect(() => () => controller?.dispose(), [controller])

	const toggle = useCallback(() => controller?.toggle(), [controller])
	return { supported: controller !== null, state, toggle }
}
