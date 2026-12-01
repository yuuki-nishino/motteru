import { type FormEvent, useState } from 'react'
import { listNameSchema } from '../../shared/api'

type Entry = { id: string; name: string }

type Props = {
	title: string
	noun: string
	entries: Entry[]
	busy: boolean
	deleteMode: 'move' | 'clear'
	invalid: (message: string) => void
	onAdd: (name: string) => Promise<boolean>
	onRename: (id: string, name: string) => Promise<boolean>
	onDelete: (id: string, moveTo: string) => Promise<boolean>
}

type Editing = { id: string } | 'new' | null

export function NameList({ title, noun, entries, busy, deleteMode, invalid, onAdd, onRename, onDelete }: Props) {
	const [editing, setEditing] = useState<Editing>(null)
	const [name, setName] = useState('')
	const [moveTo, setMoveTo] = useState('')

	const open = (next: Editing, current: Entry | null) => {
		setEditing(next)
		setName(current?.name ?? '')
		setMoveTo(entries.find((entry) => entry.id !== current?.id)?.id ?? '')
	}

	async function submit(event: FormEvent) {
		event.preventDefault()
		const parsed = listNameSchema.safeParse(name)
		if (!parsed.success) return invalid(`${noun}の名前を1〜30文字で入力してください。`)
		const ok = editing === 'new' ? await onAdd(parsed.data) : editing ? await onRename(editing.id, parsed.data) : false
		if (ok) setEditing(null)
	}

	async function remove(id: string) {
		if (await onDelete(id, moveTo)) setEditing(null)
	}

	const form = (current: Entry | null) => (
		<form className="field editor" onSubmit={submit}>
			<label htmlFor={`${noun}-name`}>{noun}の名前</label>
			<input id={`${noun}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={30} autoComplete="off" />
			<div className="actions">
				<button className="btn pri" type="submit" disabled={busy}>
					{current ? '保存' : '追加'}
				</button>
				<button className="btn" type="button" onClick={() => setEditing(null)}>
					やめる
				</button>
			</div>
			{current && deleteMode === 'move' && (
				<>
					<label htmlFor={`${noun}-move`}>品目の移し先</label>
					{entries.length > 1 ? (
						<>
							<select id={`${noun}-move`} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
								{entries
									.filter((entry) => entry.id !== current.id)
									.map((entry) => (
										<option key={entry.id} value={entry.id}>
											{entry.name}
										</option>
									))}
							</select>
							<button className="btn danger" type="button" disabled={busy || !moveTo} onClick={() => remove(current.id)}>
								品目を移して削除
							</button>
						</>
					) : (
						<p className="sub">最後の{noun}は削除できません。</p>
					)}
				</>
			)}
			{current && deleteMode === 'clear' && (
				<>
					<p className="sub">削除すると、この{noun}の品目は「店未設定」になります。</p>
					<button className="btn danger" type="button" disabled={busy} onClick={() => remove(current.id)}>
						{noun}を削除
					</button>
				</>
			)}
		</form>
	)

	return (
		<section className="sec">
			<h2>{title}</h2>
			<div className="card list">
				{entries.map((entry) =>
					typeof editing === 'object' && editing?.id === entry.id ? (
						<div className="row editing" key={entry.id}>
							{form(entry)}
						</div>
					) : (
						<div className="row" key={entry.id}>
							<span className="nm">{entry.name}</span>
							<button className="lnk" type="button" aria-label={`${entry.name}を編集`} onClick={() => open({ id: entry.id }, entry)}>
								編集
							</button>
						</div>
					),
				)}
				<div className={editing === 'new' ? 'row editing' : 'row'}>
					{editing === 'new' ? (
						form(null)
					) : (
						<button className="lnk" type="button" onClick={() => open('new', null)}>
							＋ {noun}を追加
						</button>
					)}
				</div>
			</div>
		</section>
	)
}
