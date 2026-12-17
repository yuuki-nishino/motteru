import type { ShoppingError, StockError } from '../shared/api'

export function monthDay(date: string): string {
	const [, month, day] = date.split('-')
	return `${Number(month)}月${Number(day)}日`
}

export const FAILED_MESSAGE = '更新できませんでした。もう一度お試しください。'

export function stockErrorMessage(error: StockError): string {
	switch (error.error) {
		case 'insufficient_stock':
			return `在庫が足りませんでした。残りは${error.available}です。`
		case 'conflict':
			return '同時に変更されました。もう一度お試しください。'
		case 'itemNotFound':
		case 'lotNotFound':
			return '見つかりませんでした。一覧を読み直しました。'
	}
}

export function shoppingErrorMessage(error: ShoppingError): string {
	switch (error.error) {
		case 'alreadyBought':
			return 'すでに補充済みです。一覧を読み直しました。'
		case 'entryNotFound':
		case 'itemNotFound':
			return '見つかりませんでした。一覧を読み直しました。'
	}
}

export function formatYen(costMicroYen: number): string {
	const yen = costMicroYen / 1_000_000
	return `¥${yen < 1 ? yen.toFixed(2) : Math.round(yen).toLocaleString('ja-JP')}`
}
