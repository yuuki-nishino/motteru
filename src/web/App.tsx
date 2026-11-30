import { useEffect, useState } from 'react'
import type { MeResponse } from '../shared/api'
import { type MeResult, fetchMe } from './api'
import { CreateHousehold } from './screens/CreateHousehold'
import { Login } from './screens/Login'
import { Shell } from './screens/Shell'

type State = { status: 'loading' } | { status: 'failed' } | { status: 'loaded'; result: MeResult }

export function App() {
	const [state, setState] = useState<State>({ status: 'loading' })

	useEffect(() => {
		fetchMe().then(
			(result) => setState({ status: 'loaded', result }),
			() => setState({ status: 'failed' }),
		)
	}, [])

	const setMe = (me: MeResponse) => setState({ status: 'loaded', result: { kind: 'ok', me } })

	if (state.status === 'loading') return <div className="screen" aria-busy="true" />
	if (state.status === 'failed') {
		return (
			<main className="screen center">
				<p>読み込めませんでした。時間をおいて開き直してください。</p>
			</main>
		)
	}
	if (state.result.kind === 'unauthenticated') return <Login />
	const { me } = state.result
	return me.kind === 'needsHousehold' ? (
		<CreateHousehold user={me.user} onCreated={setMe} />
	) : (
		<Shell household={me.household} />
	)
}
