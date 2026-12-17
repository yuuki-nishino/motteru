import { useCallback, useEffect, useState } from 'react'
import type { HouseholdDto, UserDto } from '../../shared/api'
import { itemIdSchema } from '../../shared/ids'
import { Home } from './Home'
import { Inventory } from './Inventory'
import { ItemDetail } from './ItemDetail'
import { Settings } from './Settings'
import { Shopping } from './Shopping'

const TABS = [
	{ path: '/', label: 'ホーム' },
	{ path: '/inventory', label: '在庫' },
	{ path: '/shopping', label: '買い物' },
	{ path: '/settings', label: '設定' },
] as const

const DETAIL_PATH = /^\/inventory\/([^/]+)$/

const detailIdAt = (pathname: string) => {
	const id = DETAIL_PATH.exec(pathname)?.[1]
	return id && itemIdSchema.safeParse(id).success ? id : null
}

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

	const detailId = detailIdAt(path)
	const current = TABS.find((t) => t.path === (detailId ? '/inventory' : path)) ?? TABS[0]
	const go = useCallback((to: string, replace = false) => {
		if (replace) history.replaceState(null, '', to)
		else history.pushState(null, '', to)
		setPath(to)
	}, [])

	const tabBar = (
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
	)

	if (detailId) {
		return (
			<div className="screen">
				<ItemDetail key={detailId} itemId={detailId} go={go} />
				{tabBar}
			</div>
		)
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
					<Inventory go={go} />
				) : current.path === '/' ? (
					<Home go={go} />
				) : (
					<Shopping householdId={household.id} />
				)}
			</main>
			{tabBar}
		</div>
	)
}
