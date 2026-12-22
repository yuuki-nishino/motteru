import { MAX_RECEIPT_BYTES } from '../../shared/proposalApi'

export const MAX_RECEIPT_SIDE = 1600
export const RECEIPT_JPEG_QUALITY = 0.85

export type ReceiptImageErrorReason = 'undecodable' | 'too_large'

export class ReceiptImageError extends Error {
	constructor(readonly reason: ReceiptImageErrorReason) {
		super(`receipt image: ${reason}`)
	}
}

export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
	const scale = Math.min(1, maxSide / Math.max(width, height))
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// An <img> draws with the EXIF orientation applied in every browser we support (Safari 13.1+, Chrome 81+),
// and naturalWidth/naturalHeight are the rotated size, so the canvas needs no orientation handling of its own.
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
		// A browser that cannot encode JPEG hands back a PNG, which the server would refuse.
		if (!blob || blob.type !== 'image/jpeg') throw new ReceiptImageError('undecodable')
		if (blob.size > MAX_RECEIPT_BYTES) throw new ReceiptImageError('too_large')
		return blob
	} finally {
		release()
	}
}
