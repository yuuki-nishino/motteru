import { useState } from 'react'

function readCollapsed(storageKey: string): Set<string> {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
		return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [])
	} catch {
		return new Set()
	}
}

export function useCollapsed(storageKey: string): [ReadonlySet<string>, (key: string) => void] {
	const [collapsed, setCollapsed] = useState(() => readCollapsed(storageKey))

	function toggle(key: string) {
		const next = new Set(collapsed)
		if (!next.delete(key)) next.add(key)
		setCollapsed(next)
		try {
			localStorage.setItem(storageKey, JSON.stringify([...next]))
		} catch {
			return
		}
	}

	return [collapsed, toggle]
}
