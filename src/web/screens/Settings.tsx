import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { type HouseholdDto, type HouseholdResponse, type UserDto, householdNameSchema } from '../../shared/api'
import {
	createCategory,
	createInvitation,
	createStore,
	deleteCategory,
	deleteStore,
	fetchAiUsage,
	fetchHousehold,
	logout,
	renameCategory,
	renameHousehold,
	renameStore,
	revokeInvitation,
} from '../api'
import type { AiUsageResponse } from '../../shared/proposalApi'
import { formatYen } from '../format'
import { NameList } from './NameList'

type Props = {
	user: UserDto
	household: HouseholdDto
	onRenamed: (household: HouseholdDto) => void
	onLoggedOut: () => void
}

const ROLE_LABEL = { owner: '管理者', member: 'メンバー' } as const

const formatDate = (instant: string) =>
	new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', timeZone: 'Asia/Tokyo' }).format(new Date(instant))

export function Settings({ user, household, onRenamed, onLoggedOut }: Props) {
	const [data, setData] = useState<HouseholdResponse | null>(null)
	const [usage, setUsage] = useState<AiUsageResponse | 'failed' | null>(null)
	const [name, setName] = useState(household.name)
	const [link, setLink] = useState<{ id: string; url: string } | null>(null)
	const [copied, setCopied] = useState(false)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const reload = useCallback(() => fetchHousehold().then(setData), [])

	useEffect(() => {
		reload().catch(() => setError('読み込めませんでした。時間をおいて開き直してください。'))
	}, [reload])

	useEffect(() => {
		fetchAiUsage().then(setUsage, () => setUsage('failed'))
	}, [])

	async function run(action: () => Promise<void>, failure: string): Promise<boolean> {
		setBusy(true)
		setError(null)
		let ok = true
		try {
			await action()
		} catch {
			setError(failure)
			ok = false
		}
		setBusy(false)
		return ok
	}

	function submitName(event: FormEvent) {
		event.preventDefault()
		const parsed = householdNameSchema.safeParse(name)
		if (!parsed.success) {
			setError('世帯の名前を1〜40文字で入力してください。')
			return
		}
		return run(async () => {
			const renamed = await renameHousehold(parsed.data)
			setName(renamed.name)
			onRenamed(renamed)
		}, '名前を変えられませんでした。もう一度お試しください。')
	}

	const invite = () =>
		run(async () => {
			const created = await createInvitation()
			setLink({ id: created.id, url: created.url })
			setCopied(false)
			await reload()
			if (!navigator.share) return
			try {
				await navigator.share({
					title: 'motteru に招待します',
					text: `${household.name} の在庫を一緒に見られます。`,
					url: created.url,
				})
			} catch (shareError) {
				if (!(shareError instanceof DOMException && shareError.name === 'AbortError')) throw shareError
			}
		}, '招待リンクを作れませんでした。もう一度お試しください。')

	const revoke = (id: string) =>
		run(async () => {
			await revokeInvitation(id)
			if (link?.id === id) setLink(null)
			await reload()
		}, '取り消せませんでした。もう一度お試しください。')

	async function copy(url: string) {
		try {
			await navigator.clipboard.writeText(url)
			setCopied(true)
		} catch {
			setError('コピーできませんでした。リンクを長押ししてコピーしてください。')
		}
	}

	const change = (action: () => Promise<unknown>) =>
		run(async () => {
			await action()
			await reload()
		}, '変更できませんでした。もう一度お試しください。')

	const leave = () => run(async () => {
		await logout()
		onLoggedOut()
	}, 'ログアウトできませんでした。もう一度お試しください。')

	return (
		<>
			{error && <p className="error" role="alert">{error}</p>}
			<section className="sec">
				<h2>世帯の名前</h2>
				<form className="card field" onSubmit={submitName}>
					<label htmlFor="household-name">世帯の名前</label>
					<input id="household-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" />
					<button className="btn pri" type="submit" disabled={busy}>
						保存
					</button>
				</form>
			</section>

			<section className="sec">
				<h2>世帯のメンバー</h2>
				<div className="card list" aria-busy={!data}>
					{data?.members.map((member) => (
						<div className="row" key={member.userId}>
							<span className="av" aria-hidden="true">{member.displayName.slice(0, 1)}</span>
							<span className="nm">
								{member.displayName}
								<span className="sub">
									{ROLE_LABEL[member.role]}
									{member.userId === user.id && '・あなた'}
								</span>
							</span>
						</div>
					))}
					<div className="row">
						<button className="lnk" type="button" onClick={invite} disabled={busy}>
							＋ メンバーを招待
						</button>
					</div>
					{link && (
						<div className="row">
							<div className="field grow">
								<label htmlFor="invite-url">招待リンク</label>
								<input id="invite-url" value={link.url} readOnly onFocus={(e) => e.currentTarget.select()} />
							</div>
							<button className="btn" type="button" onClick={() => copy(link.url)}>
								{copied ? 'コピーしました' : 'コピー'}
							</button>
						</div>
					)}
				</div>
			</section>

			{data && data.invitations.length > 0 && (
				<section className="sec">
					<h2>招待中</h2>
					<div className="card list">
						{data.invitations.map((pending) => (
							<div className="row" key={pending.id}>
								<span className="nm">
									未使用の招待
									<span className="sub">期限 {formatDate(pending.expiresAt)}</span>
								</span>
								<button className="lnk" type="button" onClick={() => revoke(pending.id)} disabled={busy}>
									取り消す
								</button>
							</div>
						))}
					</div>
				</section>
			)}

			{data && (
				<>
					<NameList
						title="カテゴリ"
						noun="カテゴリ"
						entries={data.categories}
						busy={busy}
						deleteMode="move"
						invalid={setError}
						onAdd={(name) => change(() => createCategory(name))}
						onRename={(id, name) => change(() => renameCategory(id, name))}
						onDelete={(id, moveTo) => change(() => deleteCategory(id, moveTo))}
					/>
					<NameList
						title="よく行く店"
						noun="店"
						entries={data.stores}
						busy={busy}
						deleteMode="clear"
						invalid={setError}
						onAdd={(name) => change(() => createStore(name))}
						onRename={(id, name) => change(() => renameStore(id, name))}
						onDelete={(id) => change(() => deleteStore(id))}
					/>
				</>
			)}

			<section className="sec">
				<h2>今月の AI の費用</h2>
				<div className="card list" aria-busy={usage === null}>
					<div className="row">
						<span className="nm">
							{usage === 'failed' ? '読み込めませんでした。' : usage ? formatYen(usage.costMicroYen) : '　'}
							{usage && usage !== 'failed' && <span className="sub">{usage.calls}回 呼び出し</span>}
						</span>
					</div>
				</div>
			</section>

			<div className="card list">
				<div className="row">
					<button className="lnk" type="button" onClick={leave} disabled={busy}>
						ログアウト
					</button>
				</div>
			</div>
		</>
	)
}
