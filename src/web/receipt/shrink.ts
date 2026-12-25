import { MAX_RECEIPT_BYTES } from '../../shared/proposalApi'
import { fitWithin } from './fit'

export const MAX_RECEIPT_SIDE = 1600
export const RECEIPT_JPEG_QUALITY = 0.85

export type ReceiptImageErrorReason = 'undecodable' | 'too_large'

export class ReceiptImageError extends Error {
	constructor(readonly reason: ReceiptImageErrorReason) {
		super(`receipt image: ${reason}`)
	}
}

// <img> は EXIF の向きを当てて描く（Safari 13.1 以降、Chrome 81 以降）。naturalWidth と naturalHeight も回したあとの大きさなので、canvas で向きを直さない。
function decode(file: File): Promise<{ image: HTMLImageElement; release: () => void }> {
	const url = URL.createObjectURL(file)
	const image = new Image()
	const release = () => {
		image.src = ''
		URL.revokeObjectURL(url)
	}
	return new Promise((resolve, reject) => {
		image.onload = () => resolve({ image, release })
		image.onerror = () => {
			release()
			reject(new ReceiptImageError('undecodable'))
		}
		image.src = url
	})
}

const toBlob = (canvas: HTMLCanvasElement): Promise<Blob | null> =>
	new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', RECEIPT_JPEG_QUALITY))

export async function shrinkReceipt(file: File): Promise<Blob> {
	const { image, release } = await decode(file)
	try {
		if (image.naturalWidth === 0 || image.naturalHeight === 0) throw new ReceiptImageError('undecodable')
		const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, MAX_RECEIPT_SIDE)
		const canvas = document.createElement('canvas')
		canvas.width = width
		canvas.height = height
		const context = canvas.getContext('2d')
		if (!context) throw new ReceiptImageError('undecodable')
		context.fillStyle = '#fff'
		context.fillRect(0, 0, width, height)
		context.drawImage(image, 0, 0, width, height)
		const blob = await toBlob(canvas)
		canvas.width = 0
		canvas.height = 0
		// JPEG にできないブラウザは PNG を返す。サーバーは JPEG しか受け取らない。
		if (!blob || blob.type !== 'image/jpeg') throw new ReceiptImageError('undecodable')
		if (blob.size > MAX_RECEIPT_BYTES) throw new ReceiptImageError('too_large')
		return blob
	} finally {
		release()
	}
}
