import type { WardrobeAction } from '../../../../shared/wardrobe-agent'
import type { ChatAssets } from './chatAssets'
import type { WardrobeRepository } from './types'
import { removePhotoBackground } from './photoProcessor'
import { categories, colors, currencies, isStoredPhoto, priorities, seasons } from './types'
import type { Garment, WishlistDraft } from './types'

export function parsePrice(value: string): number | null {
  const normalized = value.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  if (!normalized) return null
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) throw new Error('Укажите цену числом, например 12 500 или 12500,50.')
  const [whole, decimal = ''] = normalized.split('.')
  const minor = Number(whole) * 100 + Number(decimal.padEnd(2, '0'))
  if (!Number.isSafeInteger(minor) || minor > 99_999_999_999) throw new Error('Сумма слишком большая.')
  return minor
}

export function formatPrice(minor: number, currency: WishlistDraft['currency']) {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency, minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(minor / 100)
}

export function wishlistPrice(item: WishlistDraft) {
  if (item.originalOffer) return new Intl.NumberFormat('ru-RU', { style: 'currency', currency: item.originalOffer.currency }).format(item.originalOffer.amount)
  return item.priceMinor === null ? 'Цена не указана' : formatPrice(item.priceMinor, item.currency)
}

export function validateWishlist(draft: WishlistDraft): WishlistDraft {
  const name = draft.name.trim()
  if (!name || name.length > 100) throw new Error('Название должно содержать от 1 до 100 символов.')
  if (!Object.hasOwn(categories, draft.category) || !Object.hasOwn(currencies, draft.currency) || !Object.hasOwn(priorities, draft.priority)) throw new Error('Проверьте категорию, валюту и приоритет.')
  if (draft.priceMinor !== null && (!Number.isSafeInteger(draft.priceMinor) || draft.priceMinor < 0 || draft.priceMinor > 99_999_999_999)) throw new Error('Укажите корректную цену.')
  const url = draft.url.trim()
  if (url) {
    let parsed: URL
    try { parsed = new URL(url) } catch { throw new Error('Ссылка должна начинаться с https:// или http://.') }
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Поддерживаются только ссылки http:// и https://.')
  }
  if (url.length > 2000 || draft.notes.length > 1000) throw new Error('Ссылка или заметка слишком длинная.')
  return { ...draft, name, url, notes: draft.notes.trim() }
}

export function validateGarment(garment: Garment): Garment {
  if (!garment.name.trim() || garment.name.trim().length > 100 || garment.brand.length > 80 || garment.notes.length > 1000) throw new Error('Проверьте название и описание вещи.')
  if (!Object.hasOwn(categories, garment.category) || !Object.hasOwn(colors, garment.color) || !Object.hasOwn(seasons, garment.season)) throw new Error('Проверьте характеристики вещи.')
  if (garment.priceMinor != null && (!Number.isSafeInteger(garment.priceMinor) || garment.priceMinor < 0 || garment.priceMinor > 99_999_999_999)) throw new Error('Укажите корректную цену вещи.')
  const photo = garment.photo
  const stored = !!photo && isStoredPhoto(photo) && !!photo.displayUrl && !!photo.originalUrl
  if (!stored && !(photo && !isStoredPhoto(photo) && photo.original instanceof Blob && photo.original.size && photo.display instanceof Blob && photo.display.size)) throw new Error('Для гардероба нужна фотография вещи.')
  return { ...garment, name: garment.name.trim(), brand: garment.brand.trim(), notes: garment.notes.trim() }
}

/** Keep the confirmed card and the original bytes together even if the optional cutout fails. */
export async function saveWishlistPhoto(
  action: Extract<WardrobeAction, { kind: 'purchase' | 'product' }>, assets: Pick<ChatAssets, 'get'>,
  repository: Pick<WardrobeRepository, 'applyAgentAction'>, cutout: boolean, remove = removePhotoBackground,
) {
  const asset = action.imageId ? await assets.get(action.imageId) : undefined
  if (!asset) throw new Error('Фото больше недоступно. Повтори поиск товара.')
  let photo = asset.photo
  let warning = ''
  if (cutout && photo.processing !== 'background-removed') {
    try { photo = await remove(photo.original) }
    catch (cause) { warning = ' Сохранён оригинал. ' + (cause instanceof Error ? cause.message : 'Не удалось убрать фон.') }
  }
  return (await repository.applyAgentAction(action, photo)) + warning
}
