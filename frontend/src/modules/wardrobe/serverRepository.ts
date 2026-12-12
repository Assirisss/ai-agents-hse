import type { WardrobeImportReport, WardrobePhotoType, WardrobePhotoUpload } from '../../../../shared/wardrobe-data'
import { arrangeOutfitLayers, validateOutfit, validateWearDate } from './outfitDomain'
import { createBrowserWardrobeRepository } from './repository'
import { displayCopy } from './photoProcessor'
import { isStoredPhoto } from './types'
import type { Garment, GarmentPhoto, Outfit, StoredPhoto, WardrobePlan, WardrobeRepository, WearEvent, WishlistItem } from './types'
import { validateGarment, validateWishlist } from './wishlistDomain'

const photoTypes = new Set<string>(['image/png', 'image/jpeg', 'image/webp'])

/**
 * Reads are retried by `apiRetry`. Writes are retried here only where repeating is harmless:
 * PUT and DELETE replace or remove by id, stylist actions carry a receipt, imports skip known items.
 * Recording a wear is not repeated, since a second POST would record it twice.
 */
const writeRetryDelays = [1000, 2000, 4000, 8000]
function repeatable(url: string, method: string) {
  return method === 'PUT' || method === 'DELETE' || url.endsWith('/actions') || url.includes('/import/')
}
const outage = (response: Response) => [502, 503, 504].includes(response.status)
  || (response.status === 500 && !(response.headers.get('content-type') ?? '').includes('json'))

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const delays = method !== 'GET' && repeatable(url, method) ? writeRetryDelays : []
  let response!: Response
  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetch(url, { ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined })
      if (!outage(response) || attempt >= delays.length) break
    } catch {
      if (attempt >= delays.length) throw new Error('Сервер гардероба недоступен. Он перезапускается сам; попробуй ещё раз через несколько секунд.')
    }
    await new Promise(resolve => setTimeout(resolve, delays[attempt]))
  }
  if (outage(response)) throw new Error('Сервер гардероба перезапускается. Страница откроется сама, как только он ответит.')
  if (response.status === 204) return undefined as T
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error || (response.status === 413 ? 'Фотография слишком большая.' : 'Сервер гардероба не смог выполнить запрос.'))
  return body as T
}
const send = <T>(url: string, method: string, body?: unknown) => request<T>(url, { method, body: body === undefined ? undefined : JSON.stringify(body) })

async function base64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let text = ''
  for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(text)
}
/** Files of other kinds (or with an unknown type) are re-encoded so the server can verify them. */
async function normalized(blob: Blob): Promise<Blob> {
  if (photoTypes.has(blob.type)) return blob
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width; canvas.height = bitmap.height
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Не удалось подготовить фото.')), 'image/png'))
  } finally { bitmap.close() }
}
async function upload(photo: GarmentPhoto): Promise<WardrobePhotoUpload> {
  const [display, original] = await Promise.all([normalized(await displayCopy(photo.display)), normalized(photo.original)])
  return { processing: photo.processing, display: await base64(display), displayType: display.type as WardrobePhotoType, original: await base64(original), originalType: original.type as WardrobePhotoType }
}
const uploadOf = (photo: Garment['photo'] | undefined) => photo && !isStoredPhoto(photo) ? upload(photo) : Promise.resolve(undefined)

/** Blobs for code that works with pixels (vision, background removal), whatever form the photo is in. */
export async function loadPhoto(photo: GarmentPhoto | StoredPhoto): Promise<GarmentPhoto> {
  if (!isStoredPhoto(photo)) return photo
  const [display, original] = await Promise.all([photo.displayUrl, photo.originalUrl].map(async url => {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Фотография вещи недоступна.')
    return response.blob()
  }))
  return { display, original, processing: photo.processing }
}

const withoutPhoto = <T extends { photo?: unknown }>(value: T): Omit<T, 'photo'> => { const copy = { ...value }; delete copy.photo; return copy }

/** The wardrobe lives in the backend database; this repository only talks to `/api/wardrobe/data`. */
export function createServerWardrobeRepository(base = '/api/wardrobe/data', namespace = 'graphite-wardrobe') {
  const garmentUrl = (id: string) => `${base}/garments/${encodeURIComponent(id)}`
  const list = () => request<Garment[]>(`${base}/garments`)
  async function applyAgentActionWithReceipt(action: Parameters<WardrobeRepository['applyAgentAction']>[0], photo?: GarmentPhoto) {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(action.id)) throw new Error('Недопустимый идентификатор действия.')
    const now = new Date().toISOString()
    const id = `stylist-${action.id}`
    let body: Record<string, unknown>
    if (action.kind === 'outfit') {
      const garments = await list()
      if (action.garmentIds.length < 1 || action.garmentIds.length > 20 || new Set(action.garmentIds).size !== action.garmentIds.length || action.garmentIds.some(garmentId => !garments.some(item => item.id === garmentId))) throw new Error('Состав изменился или недопустим: проверьте вещи и попросите стилиста обновить образ.')
      const draft = validateOutfit({ name: action.name, notes: action.notes, layers: arrangeOutfitLayers(action.garmentIds, garments) })
      body = { id: action.id, kind: 'outfit', outfit: { ...draft, id, createdAt: now, updatedAt: now } }
    } else if (action.kind === 'purchase' || action.kind === 'product') {
      if (action.imageId && !photo) throw new Error('Фотография предложения недоступна.')
      body = { id: action.id, kind: action.kind, photo: photo ? await upload(photo) : undefined, item: { ...validateWishlist(action.draft), id, status: 'planned', createdAt: now, updatedAt: now } }
    } else if (action.kind === 'garment') {
      if (!photo) throw new Error('Сначала добавьте фотографию вещи.')
      const garment = validateGarment({ ...action.draft, id, photo, createdAt: now, updatedAt: now })
      body = { id: action.id, kind: 'garment', garment: withoutPhoto(garment), photo: await upload(photo) }
    } else if (action.kind === 'update') {
      const previous = (await list()).find(item => item.id === action.garmentId)
      if (!previous || previous.updatedAt !== action.expectedUpdatedAt) throw new Error('Вещь изменилась или удалена после ответа стилиста. Попросите обновить предложение.')
      if (action.replacePhoto && !photo) throw new Error('Не передана новая фотография.')
      const garment = validateGarment({ ...previous, ...action.draft, updatedAt: now })
      body = { id: action.id, kind: 'update', garment: withoutPhoto(garment), expectedUpdatedAt: action.expectedUpdatedAt, photo: action.replacePhoto && photo ? await upload(photo) : undefined }
    } else if (action.kind === 'wear') {
      validateWearDate(action.date)
      body = { id: action.id, kind: 'wear', outfitId: action.outfitId, date: action.date, expectedUpdatedAt: action.expectedUpdatedAt }
    } else throw new Error('Неизвестное действие стилиста.')
    return send<{ message: string; recordId?: string }>(`${base}/actions`, 'POST', body)
  }
  return {
    namespace,
    list,
    async save(garment) {
      const valid = validateGarment(garment)
      await send(garmentUrl(valid.id), 'PUT', { garment: withoutPhoto(valid), photo: await uploadOf(valid.photo) })
    },
    async addMany(items) {
      let added = 0
      // One request per garment keeps each body small and lets a single bad photo fail alone.
      for (const item of items.map(validateGarment)) {
        const photo = await uploadOf(item.photo)
        if (!photo) continue
        if ((await send<{ added: boolean }>(garmentUrl(item.id), 'PUT', { garment: withoutPhoto(item), photo, ifAbsent: true })).added) added++
      }
      return added
    },
    async remove(id) { await send(garmentUrl(id), 'DELETE') },
    listPlans: () => request<WardrobePlan[]>(`${base}/plans`),
    async setPlan(date, outfitId) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Некорректная дата плана.')
      await send(`${base}/plans/${date}`, 'PUT', { outfitId })
    },
    listOutfits: () => request<Outfit[]>(`${base}/outfits`),
    async saveOutfit(outfit) {
      const draft = validateOutfit(outfit)
      await send(`${base}/outfits/${encodeURIComponent(outfit.id)}`, 'PUT', { ...outfit, ...draft })
    },
    async removeOutfit(id) { await send(`${base}/outfits/${encodeURIComponent(id)}`, 'DELETE') },
    listWearEvents: () => request<WearEvent[]>(`${base}/wears`),
    async recordWear(outfitId, date) {
      validateWearDate(date)
      return send<WearEvent>(`${base}/wears`, 'POST', { outfitId, date })
    },
    async removeWearEvent(id) { await send(`${base}/wears?id=${encodeURIComponent(id)}`, 'DELETE') },
    listWishlist: () => request<WishlistItem[]>(`${base}/wishlist`),
    async saveWishlistItem(item) {
      const draft = validateWishlist(item)
      return send<WishlistItem>(`${base}/wishlist/${encodeURIComponent(item.id)}`, 'PUT', { ...withoutPhoto({ ...item, ...draft }), photo: await uploadOf(item.photo) })
    },
    async removeWishlistItem(id) { await send(`${base}/wishlist/${encodeURIComponent(id)}`, 'DELETE') },
    async purchaseWishlistItem(id, garment) {
      const valid = validateGarment(garment)
      const photo = await uploadOf(valid.photo)
      if (!photo) throw new Error('Для покупки нужна новая фотография вещи.')
      return send(`${base}/wishlist/${encodeURIComponent(id)}/purchase`, 'POST', { garment: withoutPhoto(valid), photo })
    },
    async applyAgentAction(action, photo) { return (await applyAgentActionWithReceipt(action, photo)).message },
    applyAgentActionWithReceipt,
    importSecondBrain: () => send<WardrobeImportReport>(`${base}/import/secondbrain`, 'POST'),
  } satisfies WardrobeRepository & { applyAgentActionWithReceipt: typeof applyAgentActionWithReceipt }
}

export const serverWardrobeRepository = createServerWardrobeRepository()
export const WARDROBE_CHANGED = 'graphite:wardrobe-changed'

const MIGRATED = 'graphite-wardrobe:moved-to-server'

/**
 * Older versions kept everything in IndexedDB. Moves it to the server once and leaves the browser copy untouched as a backup.
 * Returns how many garments were moved.
 */
export async function moveBrowserWardrobeToServer(server: WardrobeRepository, databaseName = 'graphite-wardrobe'): Promise<number> {
  if (localStorage.getItem(MIGRATED) || typeof indexedDB === 'undefined') return 0
  const databases = await indexedDB.databases?.().catch(() => null)
  if (databases && !databases.some(item => item.name === databaseName)) { localStorage.setItem(MIGRATED, new Date().toISOString()); return 0 }
  const legacy = createBrowserWardrobeRepository(databaseName)
  const [garments, outfits, wears, wishlist, plans] = await Promise.all([legacy.list(), legacy.listOutfits(), legacy.listWearEvents(), legacy.listWishlist(), legacy.listPlans().catch(() => [])])
  const moved = garments.length ? await server.addMany(garments) : 0
  // Upload old Blob-backed wishlist entries individually so a retry keeps both the photo and purchase status.
  for (const item of wishlist) {
    const photo = await uploadOf(item.photo)
    if (photo) await send(`/api/wardrobe/data/wishlist/${encodeURIComponent(item.id)}`, 'PUT', { ...withoutPhoto(item), photo, importIfAbsent: true })
  }
  if (outfits.length || wears.length || wishlist.length || plans.length) {
    await send(`/api/wardrobe/data/import/legacy`, 'POST', { outfits, wears, wishlist: wishlist.map(item => withoutPhoto(item)), plans })
  }
  localStorage.setItem(MIGRATED, new Date().toISOString())
  return moved
}
