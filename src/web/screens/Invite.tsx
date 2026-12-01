import { useEffect, useState } from 'react'
import type { InvitationUnavailableReason, MeResponse } from '../../shared/api'
import { acceptInvitation } from '../api'

type Failure = InvitationUnavailableReason | 'already_member' | 'unknown'

const MESSAGES: Record<Failure, string> = {
	expired: 'この招待リンクは期限が切れています。招待した人に、新しいリンクをもらってください。',
	used: 'この招待リンクはすでに使われています。招待した人に、新しいリンクをもらってください。',
	revoked: 'この招待リンクは取り消されました。招待した人に、新しいリンクをもらってください。',
	not_found: 'この招待リンクが見つかりません。リンクが途中で切れていないか確かめてください。',
	already_member: 'すでに別の世帯に入っているため、参加できません。',
	unknown: '参加できませんでした。時間をおいて、もう一度リンクを開いてください。',
}

type Props = {
	token: string
	signedIn: boolean
	onJoined: (me: MeResponse) => void
}

export function Invite({ token, signedIn, onJoined }: Props) {
	const [failure, setFailure] = useState<Failure | null>(null)

	useEffect(() => {
		if (!signedIn) return
		let cancelled = false
		acceptInvitation(token).then(
			(outcome) => {
				if (cancelled) return
				if (outcome.kind === 'joined') onJoined(outcome.me)
				else setFailure(outcome.error.error === 'already_member' ? 'already_member' : outcome.error.reason)
			},
			() => !cancelled && setFailure('unknown'),
		)
		return () => {
			cancelled = true
		}
	}, [token, signedIn, onJoined])

	if (!signedIn) {
		return (
			<main className="screen center">
				<h1>招待されています</h1>
				<p>家族の世帯に招待されました。Google でログインすると、同じ世帯に参加できます。</p>
				<a className="btn pri" href={`/api/auth/google/login?next=/invite/${token}`}>
					Google でログインして参加
				</a>
			</main>
		)
	}
	if (!failure) {
		return (
			<main className="screen center" aria-busy="true">
				<p>参加しています…</p>
			</main>
		)
	}
	return (
		<main className="screen center">
			<h1>参加できませんでした</h1>
			<p role="alert">{MESSAGES[failure]}</p>
			<a className="btn" href="/">
				ホームへ
			</a>
		</main>
	)
}
