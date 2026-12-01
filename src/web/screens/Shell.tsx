import { useEffect, useState } from 'react'
import type { HouseholdDto, UserDto } from '../../shared/api'
import { Inventory } from './Inventory'
import { Settings } from './Settings'

const TABS = [
	{ path: '/', label: 'ホーム' },
	{ path: '/inventory', label: '在庫' },
	{ path: '/shopping', label: '買い物' },
	{ path: '/settings', label: '設定' },
] as const

const today = () =>
	new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'Asia/Tokyo' }).format(new Date())

type Props = {
	user: UserDto
	household: HouseholdDto
	onRenamed: (household: HouseholdDto) => void
	onLoggedOut: () => void
}

export function Shell({ user, household, onRenamed, onLoggedOut }: Props) {
	const [path, setPath] = useState(location.pathname)

	useEffect(() => {
		const onPop = () => setPath(location.pathname)
		window.addEventListener('popstate', onPop)
		return () => window.removeEventListener('popstate', onPop)
	}, [])

	const current = TABS.find((t) => t.path === path) ?? TABS[0]
	const go = (to: string) => {
		history.pushState(null, '', to)
		setPath(to)
	}

	return (
		<div className="screen">
			<header className="hd">
				<h1>{current.path === '/' ? household.name : current.label}</h1>
				{current.path === '/' && <span className="sub">{today()}</span>}
			</header>
			<main className="body">
				{current.path === '/settings' ? (
					<Settings user={user} household={household} onRenamed={onRenamed} onLoggedOut={onLoggedOut} />
				) : current.path === '/inventory' ? (
					<Inventory />
				) : (
					<div className="card empty">まだ何もありません。</div>
				)}
			</main>
			<nav className="tabs" aria-label="メイン">
				{TABS.map((tab) => (
					<a
						key={tab.path}
						href={tab.path}
						aria-current={tab.path === current.path ? 'page' : undefined}
						onClick={(e) => {
							e.preventDefault()
							go(tab.path)
						}}
					>
						{tab.label}
					</a>
				))}
			</nav>
		</div>
	)
}
