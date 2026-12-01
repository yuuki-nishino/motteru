import { useCallback, useEffect, useState } from 'react'
import type { HouseholdDto, MeResponse } from '../shared/api'
import { type MeResult, fetchMe } from './api'
import { CreateHousehold } from './screens/CreateHousehold'
import { Invite } from './screens/Invite'
import { Login } from './screens/Login'
import { Shell } from './screens/Shell'

const INVITE_PATH = /^\/invite\/([A-Za-z0-9_-]+)$/
const inviteTokenAt = (pathname: string) => INVITE_PATH.exec(pathname)?.[1] ?? null

type State = { status: 'loading' } | { status: 'failed' } | { status: 'loaded'; result: MeResult }

export function App() {
	const [state, setState] = useState<State>({ status: 'loading' })
	const [inviteToken, setInviteToken] = useState(() => inviteTokenAt(location.pathname))

	useEffect(() => {
		fetchMe().then(
			(result) => setState({ status: 'loaded', result }),
			() => setState({ status: 'failed' }),
		)
	}, [])

	const setMe = useCallback((me: MeResponse) => setState({ status: 'loaded', result: { kind: 'ok', me } }), [])
	const onJoined = useCallback(
		(me: MeResponse) => {
			history.replaceState(null, '', '/')
			setInviteToken(null)
			setMe(me)
		},
		[setMe],
	)

	if (state.status === 'loading') return <div className="screen" aria-busy="true" />
	if (state.status === 'failed') {
		return (
			<main className="screen center">
				<p>読み込めませんでした。時間をおいて開き直してください。</p>
			</main>
		)
	}
	if (inviteToken) {
		return <Invite token={inviteToken} signedIn={state.result.kind === 'ok'} onJoined={onJoined} />
	}
	if (state.result.kind === 'unauthenticated') return <Login />
	const { me } = state.result
	if (me.kind === 'needsHousehold') return <CreateHousehold user={me.user} onCreated={setMe} />
	const renamed = (household: HouseholdDto) => setMe({ ...me, household })
	return (
		<Shell
			user={me.user}
			household={me.household}
			onRenamed={renamed}
			onLoggedOut={() => setState({ status: 'loaded', result: { kind: 'unauthenticated' } })}
		/>
	)
}
