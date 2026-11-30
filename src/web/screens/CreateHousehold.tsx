import { type FormEvent, useState } from 'react'
import { type MeResponse, type UserDto, householdNameSchema } from '../../shared/api'
import { createHousehold } from '../api'

export function CreateHousehold({ user, onCreated }: { user: UserDto; onCreated: (me: MeResponse) => void }) {
	const [name, setName] = useState('')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function submit(event: FormEvent) {
		event.preventDefault()
		const parsed = householdNameSchema.safeParse(name)
		if (!parsed.success) {
			setError('世帯の名前を1〜40文字で入力してください。')
			return
		}
		setBusy(true)
		setError(null)
		try {
			onCreated(await createHousehold(parsed.data))
		} catch {
			setError('作成できませんでした。もう一度お試しください。')
			setBusy(false)
		}
	}

	return (
		<main className="screen center">
			<h1>はじめまして、{user.displayName}さん</h1>
			<p>まず、在庫を共有する世帯に名前をつけましょう。あとから家族を招待できます。</p>
			<form className="field" onSubmit={submit}>
				<label htmlFor="household-name">世帯の名前</label>
				<input
					id="household-name"
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="わが家"
					maxLength={40}
					autoComplete="off"
				/>
				{error && <p className="error" role="alert">{error}</p>}
				<button className="btn pri" type="submit" disabled={busy}>
					世帯を作る
				</button>
			</form>
		</main>
	)
}
