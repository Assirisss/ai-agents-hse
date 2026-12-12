import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { WardrobeProduct } from '../../../shared/wardrobe-agent.js'
import type { ProductImage } from '../research/products.js'
import sharp from 'sharp'
import { z } from 'zod'
import type { WardrobePhotoType, WardrobePhotoUpload, WardrobeStoredPhoto } from '../../../shared/wardrobe-data.js'

/* ---------- Validation: the server is the source of truth, the browser checks are only a convenience. ---------- */

export class WardrobeDataError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/)
const isoTime = z.string().min(10).max(40).refine(value => Number.isFinite(Date.parse(value)), 'Некорректное время.')
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T12:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, 'Некорректная дата.')
const category = z.enum(['tops', 'bottoms', 'outerwear', 'dresses', 'shoes', 'bags', 'accessories'])
const color = z.enum(['black', 'white', 'grey', 'beige', 'brown', 'blue', 'green', 'red', 'pink', 'yellow', 'purple', 'multicolor'])
const season = z.enum(['all', 'spring', 'summer', 'autumn', 'winter'])
const price = z.number().int().min(0).max(99_999_999_999)
const processing = z.enum(['original', 'background-removed'])

export const garmentSchema = z.object({
  id, name: z.string().trim().min(1).max(100), category, color, season,
  brand: z.string().trim().max(80), notes: z.string().trim().max(1000),
  priceMinor: price.nullable().optional(),
  source: z.object({ kind: z.literal('secondbrain'), id: z.number().int().positive() }).optional(),
  createdAt: isoTime, updatedAt: isoTime,
})
export type StoredGarment = z.infer<typeof garmentSchema>

const layer = z.object({ garmentId: id, x: z.number().finite(), y: z.number().finite(), size: z.number().finite().min(15).max(65) })
  .refine(value => value.x >= 0 && value.y >= 0 && value.x + value.size <= 100.0001 && value.y + value.size <= 100.0001, 'Вещи должны оставаться внутри доски.')
export const outfitSchema = z.object({
  id, name: z.string().trim().min(1).max(100), notes: z.string().trim().max(1000),
  layers: z.array(layer).min(1).max(20).refine(items => new Set(items.map(item => item.garmentId)).size === items.length, 'Одна вещь может быть на доске только один раз.'),
  favorite: z.boolean().optional(), createdAt: isoTime, updatedAt: isoTime,
})
export type StoredOutfit = z.infer<typeof outfitSchema>

const url = z.string().trim().max(2000).refine(value => {
  if (!value) return true
  try { return ['https:', 'http:'].includes(new URL(value).protocol) } catch { return false }
}, 'Поддерживаются только ссылки http:// и https://.')
export const wishlistSchema = z.object({
  id, name: z.string().trim().min(1).max(100), category, priceMinor: price.nullable(),
  currency: z.enum(['RUB', 'USD', 'EUR']), priority: z.enum(['high', 'normal', 'low']),
  url, notes: z.string().trim().max(1000),
  originalOffer: z.object({ amount: z.number().nonnegative().max(999999999), currency: z.string().regex(/^[A-Z]{3}$/) }).optional(),
  status: z.enum(['planned', 'purchased']).default('planned'), garmentId: id.optional(),
  createdAt: isoTime, updatedAt: isoTime,
})
export type StoredWishlistItem = z.infer<typeof wishlistSchema>

const wearSchema = z.object({
  id: z.string().max(4000), date: day, outfitId: id, outfitName: z.string().max(100), combinationKey: z.string().max(4000),
  garments: z.array(z.object({ id, name: z.string().max(100) })).max(20), createdAt: isoTime,
})
export type StoredWear = z.infer<typeof wearSchema>
export type StoredPlan = { date: string; outfitId: string; createdAt: string }

const base64 = z.string().max(40_000_000).regex(/^[A-Za-z0-9+/]*={0,2}$/)
const photoType = z.enum(['image/png', 'image/jpeg', 'image/webp'])
export const photoUploadSchema = z.object({ processing, display: base64, displayType: photoType, original: base64, originalType: photoType })

export const actionSchema = z.discriminatedUnion('kind', [
  z.object({ id, kind: z.literal('outfit'), outfit: outfitSchema }),
  z.object({ id, kind: z.literal('product'), item: wishlistSchema, photo: photoUploadSchema }),
  z.object({ id, kind: z.literal('purchase'), item: wishlistSchema, photo: photoUploadSchema.optional() }),
  z.object({ id, kind: z.literal('garment'), garment: garmentSchema, photo: photoUploadSchema }),
  z.object({ id, kind: z.literal('update'), garment: garmentSchema, expectedUpdatedAt: isoTime, photo: photoUploadSchema.optional() }),
  z.object({ id, kind: z.literal('wear'), outfitId: id, date: day, expectedUpdatedAt: isoTime }),
])
export type WardrobeActionRecord = z.infer<typeof actionSchema>

export const legacyImportSchema = z.object({
  outfits: z.array(outfitSchema).max(2000).default([]),
  wears: z.array(wearSchema).max(20000).default([]),
  wishlist: z.array(wishlistSchema).max(2000).default([]),
  plans: z.array(z.object({ date: day, outfitId: id, createdAt: isoTime })).max(2000).default([]),
  actions: z.array(z.object({ id, kind: z.string().max(20), appliedAt: isoTime })).max(5000).default([]),
})

export const combinationKey = (ids: string[]) => JSON.stringify([...new Set(ids)].sort())

/* ---------- Photos ---------- */

type Photo = { processing: WardrobePhotoUpload['processing']; display: Buffer; displayType: WardrobePhotoType; original: Buffer; originalType: WardrobePhotoType }

const MAX_DISPLAY = 6_000_000
const MAX_ORIGINAL = 25_000_000

/** Decodes and checks that both files really are images of the declared kind. */
export async function decodePhoto(upload: WardrobePhotoUpload): Promise<Photo> {
  const display = Buffer.from(upload.display, 'base64')
  const original = Buffer.from(upload.original, 'base64')
  if (!display.length || !original.length) throw new WardrobeDataError('Для гардероба нужна фотография вещи.')
  if (display.length > MAX_DISPLAY || original.length > MAX_ORIGINAL) throw new WardrobeDataError('Фотография слишком большая.', 413)
  for (const [bytes, type] of [[display, upload.displayType], [original, upload.originalType]] as const) {
    const format = await sharp(bytes).metadata().then(meta => meta.format).catch(() => undefined)
    if (`image/${format}` !== type) throw new WardrobeDataError('Файл не похож на фотографию PNG, JPEG или WebP.')
  }
  return { processing: upload.processing, display, displayType: upload.displayType, original, originalType: upload.originalType }
}

/** A display copy for files that arrive without one (imports): long side 900 px, transparency kept. */
export async function photoFromFile(bytes: Buffer, processing: Photo['processing']): Promise<Photo> {
  const meta = await sharp(bytes).metadata().catch(() => { throw new WardrobeDataError('Файл не похож на фотографию.') })
  const originalType = meta.format === 'png' ? 'image/png' : meta.format === 'webp' ? 'image/webp' : meta.format === 'jpeg' ? 'image/jpeg' : null
  if (!originalType) throw new WardrobeDataError('Поддерживаются фотографии PNG, JPEG или WebP.')
  const display = await sharp(bytes).rotate().resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).webp({ quality: 86, alphaQuality: 90 }).toBuffer()
  return { processing, display, displayType: 'image/webp', original: bytes, originalType }
}

/* ---------- Store ---------- */

type Json = { data: string }

/** Single-owner wardrobe in SQLite. Every write that touches several records runs in one transaction. */
export class WardrobeStore {
  private db: DatabaseSync
  constructor(path = ':memory:', private clock = () => new Date()) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    if (path !== ':memory:') chmodSync(path, 0o600)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS garments (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        source_kind TEXT, source_id INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS garments_by_source ON garments(source_kind, source_id) WHERE source_kind IS NOT NULL;
      CREATE TABLE IF NOT EXISTS garment_photos (garment_id TEXT PRIMARY KEY REFERENCES garments(id) ON DELETE CASCADE,
        processing TEXT NOT NULL, display BLOB NOT NULL, display_type TEXT NOT NULL, original BLOB NOT NULL, original_type TEXT NOT NULL, version TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS garment_photos_by_original_size ON garment_photos(length(original));
      CREATE TABLE IF NOT EXISTS outfits (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS wear_events (id TEXT PRIMARY KEY, date TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS wear_events_by_date ON wear_events(date);
      CREATE TABLE IF NOT EXISTS wishlist (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS wishlist_photos (item_id TEXT PRIMARY KEY REFERENCES wishlist(id) ON DELETE CASCADE,
        processing TEXT NOT NULL, display BLOB NOT NULL, display_type TEXT NOT NULL, original BLOB NOT NULL, original_type TEXT NOT NULL, version TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS stylist_products (id TEXT PRIMARY KEY, data TEXT NOT NULL, bytes BLOB NOT NULL, type TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS plans (date TEXT PRIMARY KEY, outfit_id TEXT NOT NULL REFERENCES outfits(id) ON DELETE CASCADE, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_actions (id TEXT PRIMARY KEY, kind TEXT NOT NULL, applied_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_action_garments (action_id TEXT PRIMARY KEY REFERENCES agent_actions(id) ON DELETE CASCADE, garment_id TEXT NOT NULL);`)
  }

  close() { this.db.close() }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = work(); this.db.exec('COMMIT'); return result } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  private all<T>(sql: string, ...params: (string | number | null)[]) { return (this.db.prepare(sql).all(...params) as Json[]).map(row => JSON.parse(row.data) as T) }
  private one<T>(sql: string, ...params: (string | number | null)[]) { const row = this.db.prepare(sql).get(...params) as Json | undefined; return row ? JSON.parse(row.data) as T : undefined }
  private now() { return this.clock().toISOString() }

  /* Garments */
  photoOf(garmentId: string, collection: 'garments' | 'wishlist' = 'garments'): WardrobeStoredPhoto | null {
    const row = this.db.prepare(`SELECT processing, version FROM ${collection === 'garments' ? 'garment_photos WHERE garment_id' : 'wishlist_photos WHERE item_id'}=?`).get(garmentId) as { processing: WardrobeStoredPhoto['processing']; version: string } | undefined
    if (!row) return null
    const base = `/api/wardrobe/data/${collection}/${encodeURIComponent(garmentId)}/photo`
    return { processing: row.processing, displayUrl: `${base}/display?v=${row.version}`, originalUrl: `${base}/original?v=${row.version}` }
  }
  private writePhoto(collection: 'garments' | 'wishlist', itemId: string, photo: Photo) {
    const [table, key] = collection === 'garments' ? ['garment_photos', 'garment_id'] : ['wishlist_photos', 'item_id']
    this.db.prepare(`INSERT INTO ${table}(${key}, processing, display, display_type, original, original_type, version) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(${key}) DO UPDATE SET processing=excluded.processing, display=excluded.display, display_type=excluded.display_type,
          original=excluded.original, original_type=excluded.original_type, version=excluded.version`)
        .run(itemId, photo.processing, photo.display, photo.displayType, photo.original, photo.originalType, Date.now().toString(36) + Math.random().toString(36).slice(2, 6))
  }
  saveProduct(card: WardrobeProduct, image?: ProductImage) {
    this.transaction(() => {
      this.db.prepare('INSERT INTO stylist_products(id,data,bytes,type) VALUES(?,?,?,?)').run(card.imageId ?? card.id, JSON.stringify(card), image?.bytes ?? Buffer.alloc(0), image?.type ?? '')
      this.db.exec('DELETE FROM stylist_products WHERE rowid IN (SELECT rowid FROM stylist_products ORDER BY rowid DESC LIMIT -1 OFFSET 96)')
    })
  }
  product(id: string) { return this.one<WardrobeProduct>('SELECT data FROM stylist_products WHERE id=?', id) }
  productImage(id: string) {
    return this.db.prepare('SELECT bytes,type FROM stylist_products WHERE id=? AND length(bytes)>0').get(id) as { bytes: Uint8Array; type: WardrobePhotoType } | undefined
  }
  garments() {
    return this.all<StoredGarment>('SELECT data FROM garments ORDER BY created_at DESC, id').map(garment => ({ ...garment, photo: this.photoOf(garment.id) }))
  }
  garment(garmentId: string) { return this.one<StoredGarment>('SELECT data FROM garments WHERE id=?', garmentId) }
  private writeGarment(garment: StoredGarment, photo?: Photo) {
    this.db.prepare(`INSERT INTO garments(id, data, created_at, updated_at, source_kind, source_id) VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`)
      .run(garment.id, JSON.stringify(garment), garment.createdAt, garment.updatedAt, garment.source?.kind ?? null, garment.source?.id ?? null)
    if (photo) {
      this.writePhoto('garments', garment.id, photo)
    } else if (!this.db.prepare('SELECT 1 FROM garment_photos WHERE garment_id=?').get(garment.id)) {
      throw new WardrobeDataError('Для гардероба нужна фотография вещи.')
    }
  }
  /** Creates or updates a garment. A new garment needs a photo; an update keeps the stored one unless a new photo is given. */
  saveGarment(garment: StoredGarment, photo?: Photo) { this.transaction(() => this.writeGarment(garment, photo)) }
  /** Adds a garment only when neither its id nor its import source is known yet. */
  addGarmentIfAbsent(garment: StoredGarment, photo: Photo): boolean {
    return this.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM garments WHERE id=?').get(garment.id)) return false
      if (garment.source && this.db.prepare('SELECT 1 FROM garments WHERE source_kind=? AND source_id=?').get(garment.source.kind, garment.source.id)) return false
      this.writeGarment(garment, photo)
      return true
    })
  }
  hasSource(kind: string, sourceId: number) { return !!this.db.prepare('SELECT 1 FROM garments WHERE source_kind=? AND source_id=?').get(kind, sourceId) }
  removeGarment(garmentId: string) { this.db.prepare('DELETE FROM garments WHERE id=?').run(garmentId) }
  photoFile(garmentId: string, variant: 'display' | 'original', collection: 'garments' | 'wishlist' = 'garments') {
    const column = variant === 'display' ? 'display' : 'original'
    const row = this.db.prepare(`SELECT ${column} AS bytes, ${column}_type AS type FROM ${collection === 'garments' ? 'garment_photos WHERE garment_id' : 'wishlist_photos WHERE item_id'}=?`).get(garmentId) as { bytes: Uint8Array; type: WardrobePhotoType } | undefined
    return row ? { bytes: Buffer.from(row.bytes), type: row.type } : null
  }

  /* Outfits */
  outfits() { return this.all<StoredOutfit>('SELECT data FROM outfits ORDER BY updated_at DESC, id') }
  private writeOutfit(outfit: StoredOutfit, insertOnly = false) {
    const missing = outfit.layers.find(item => !this.db.prepare('SELECT 1 FROM garments WHERE id=?').get(item.garmentId))
    if (missing) throw new WardrobeDataError('Одна из вещей удалена из гардероба. Уберите её с доски перед сохранением.', 409)
    this.db.prepare(`INSERT INTO outfits(id, data, updated_at) VALUES(?,?,?) ${insertOnly ? '' : 'ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at'}`)
      .run(outfit.id, JSON.stringify(outfit), outfit.updatedAt)
  }
  saveOutfit(outfit: StoredOutfit) { this.transaction(() => this.writeOutfit(outfit)) }
  removeOutfit(outfitId: string) { this.db.prepare('DELETE FROM outfits WHERE id=?').run(outfitId) }

  /* Wear history */
  wears() { return this.all<StoredWear>('SELECT data FROM wear_events ORDER BY date DESC, id') }
  private latestAllowedDay() { return new Date(this.clock().getTime() + 14 * 3600_000).toISOString().slice(0, 10) }
  private writeWear(outfitId: string, date: string, expectedUpdatedAt?: string): { event: StoredWear; existed: boolean } {
    if (date > this.latestAllowedDay()) throw new WardrobeDataError('Дата выхода должна быть не позже сегодняшней.')
    const outfit = this.one<StoredOutfit>('SELECT data FROM outfits WHERE id=?', outfitId)
    if (!outfit || (expectedUpdatedAt && outfit.updatedAt !== expectedUpdatedAt)) throw new WardrobeDataError(expectedUpdatedAt ? 'Образ изменился или удалён. Попросите стилиста обновить отметку.' : 'Образ больше не существует.', 409)
    const key = combinationKey(outfit.layers.map(item => item.garmentId))
    const eventId = `${date}:${key}`
    const existing = this.one<StoredWear>('SELECT data FROM wear_events WHERE id=?', eventId)
    if (existing) return { event: existing, existed: true }
    const garments = outfit.layers.map(item => {
      const garment = this.garment(item.garmentId)
      if (!garment) throw new WardrobeDataError('В образе есть удалённая вещь. Сначала измените состав образа.', 409)
      return { id: garment.id, name: garment.name }
    })
    const event: StoredWear = { id: eventId, date, outfitId, outfitName: outfit.name, combinationKey: key, garments, createdAt: this.now() }
    this.db.prepare('INSERT INTO wear_events(id, date, data) VALUES(?,?,?)').run(event.id, event.date, JSON.stringify(event))
    return { event, existed: false }
  }
  recordWear(outfitId: string, date: string) { return this.transaction(() => this.writeWear(outfitId, date).event) }
  removeWear(eventId: string) { this.db.prepare('DELETE FROM wear_events WHERE id=?').run(eventId) }

  /* Plans */
  plans(): StoredPlan[] {
    return (this.db.prepare('SELECT date, outfit_id AS outfitId, created_at AS createdAt FROM plans ORDER BY date').all() as StoredPlan[]).map(row => ({ ...row }))
  }
  setPlan(date: string, outfitId: string | null) {
    if (outfitId === null) { this.db.prepare('DELETE FROM plans WHERE date=?').run(date); return }
    this.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM outfits WHERE id=?').get(outfitId)) throw new WardrobeDataError('Образ больше не существует.', 409)
      this.db.prepare('INSERT INTO plans(date, outfit_id, created_at) VALUES(?,?,?) ON CONFLICT(date) DO UPDATE SET outfit_id=excluded.outfit_id, created_at=excluded.created_at').run(date, outfitId, this.now())
    })
  }

  /* Wishlist */
  wishlist() { return this.all<StoredWishlistItem>('SELECT data FROM wishlist ORDER BY created_at DESC, id').map(item => this.withWishlistPhoto(item)) }
  private withWishlistPhoto(item: StoredWishlistItem): StoredWishlistItem & { photo?: WardrobeStoredPhoto } {
    const photo = this.photoOf(item.id, 'wishlist')
    return photo ? { ...item, photo } : item
  }
  saveWishlistItem(item: StoredWishlistItem, photo?: Photo, importIfAbsent = false) {
    return this.transaction(() => {
      const previous = this.one<StoredWishlistItem>('SELECT data FROM wishlist WHERE id=?', item.id)
      if (importIfAbsent && previous) return this.withWishlistPhoto(previous)
      const saved: StoredWishlistItem = importIfAbsent ? item : { ...item, status: previous?.status ?? 'planned', garmentId: previous?.garmentId }
      this.db.prepare('INSERT INTO wishlist(id, data, created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(saved.id, JSON.stringify(saved), saved.createdAt)
      if (photo) this.writePhoto('wishlist', saved.id, photo)
      return this.withWishlistPhoto(saved)
    })
  }
  removeWishlistItem(itemId: string) { this.db.prepare('DELETE FROM wishlist WHERE id=?').run(itemId) }
  purchase(itemId: string, garment: StoredGarment, photo: Photo) {
    return this.transaction(() => {
      const item = this.one<StoredWishlistItem>('SELECT data FROM wishlist WHERE id=?', itemId)
      if (!item) throw new WardrobeDataError('Эта покупка уже удалена из списка.', 404)
      if (item.status === 'purchased') {
        const linked = item.garmentId ? this.garment(item.garmentId) : undefined
        if (!linked) throw new WardrobeDataError('Покупка уже добавлялась в гардероб, но вещь была удалена.', 409)
        return { item: this.withWishlistPhoto(item), garment: { ...linked, photo: this.photoOf(linked.id) } }
      }
      if (this.garment(garment.id)) throw new WardrobeDataError('Вещь с таким идентификатором уже существует.', 409)
      this.writeGarment(garment, photo)
      const purchased: StoredWishlistItem = { ...item, status: 'purchased', garmentId: garment.id, updatedAt: this.now() }
      this.db.prepare('UPDATE wishlist SET data=? WHERE id=?').run(JSON.stringify(purchased), itemId)
      return { item: this.withWishlistPhoto(purchased), garment: { ...garment, photo: this.photoOf(garment.id) } }
    })
  }

  /* Stylist cards: idempotent by action id, all-or-nothing. */
  applyAction(action: WardrobeActionRecord, photo?: Photo): { message: string; recordId?: string } {
    return this.transaction(() => {
      const previousAction = this.db.prepare(`
        SELECT a.kind, g.garment_id FROM agent_actions a LEFT JOIN agent_action_garments g ON g.action_id=a.id WHERE a.id=?
      `).get(action.id) as { kind: string; garment_id: string | null } | undefined
      if (previousAction) {
        const message = 'Это действие уже выполнено. Повторная запись не создана.'
        if ('garment' in action && previousAction.kind === action.kind) {
          return { message, recordId: previousAction.garment_id ?? action.garment.id }
        }
        return { message }
      }
      let message: string
      let recordId: string | undefined
      if (action.kind === 'outfit') {
        this.writeOutfit(action.outfit, true)
        message = `Образ «${action.outfit.name}» сохранён.`
      } else if (action.kind === 'purchase' || action.kind === 'product') {
        const item = { ...action.item, status: 'planned' as const, garmentId: undefined }
        this.db.prepare('INSERT INTO wishlist(id, data, created_at) VALUES(?,?,?)').run(item.id, JSON.stringify(item), item.createdAt)
        if (action.kind === 'product' && !photo) throw new WardrobeDataError('Для карточки товара нужна фотография.')
        if (photo) this.writePhoto('wishlist', item.id, photo)
        message = `«${item.name}» добавлено в желания.`
      } else if (action.kind === 'garment') {
        if (!photo) throw new WardrobeDataError('Сначала добавьте фотографию вещи.')
        // Compare original bytes, including photos stored before this check existed.
        const duplicate = this.db.prepare(`
          SELECT g.data, p.processing FROM garment_photos p JOIN garments g ON g.id=p.garment_id
          WHERE length(p.original)=? AND p.original_type=? AND p.original=?
          ORDER BY (p.processing='background-removed') DESC, g.created_at, g.id LIMIT 1
        `).get(photo.original.length, photo.originalType, photo.original) as (Json & { processing: Photo['processing'] }) | undefined
        if (duplicate) {
          const existing = JSON.parse(duplicate.data) as StoredGarment
          recordId = existing.id
          if (photo.processing === 'background-removed' && duplicate.processing === 'original') {
            const updatedAt = new Date(Math.max(Date.parse(this.now()), Date.parse(existing.updatedAt) + 1)).toISOString()
            this.writeGarment({ ...existing, updatedAt }, photo)
            message = `Вещь «${existing.name}» уже в гардеробе. Фон удалён, фото этой вещи обновлено.`
          } else {
            message = `Вещь «${existing.name}» уже в гардеробе. Повторная запись не создана.`
          }
        } else {
          if (this.garment(action.garment.id)) throw new WardrobeDataError('Вещь с таким идентификатором уже существует.', 409)
          this.writeGarment(action.garment, photo)
          recordId = action.garment.id
          message = `Вещь «${action.garment.name}» добавлена${photo.processing === 'background-removed' ? ' с фото без фона' : ''}.`
        }
      } else if (action.kind === 'update') {
        const previous = this.garment(action.garment.id)
        if (!previous || previous.updatedAt !== action.expectedUpdatedAt) throw new WardrobeDataError('Вещь изменилась или удалена после ответа стилиста. Попросите обновить предложение.', 409)
        this.writeGarment({ ...action.garment, createdAt: previous.createdAt, source: previous.source }, photo)
        recordId = previous.id
        message = `Данные вещи «${action.garment.name}» обновлены.`
      } else {
        const { existed } = this.writeWear(action.outfitId, action.date, action.expectedUpdatedAt)
        message = existed ? 'Это сочетание уже отмечено на выбранную дату.' : `Выход ${action.date} отмечен.`
      }
      this.db.prepare('INSERT INTO agent_actions(id, kind, applied_at) VALUES(?,?,?)').run(action.id, action.kind, this.now())
      if (recordId) this.db.prepare('INSERT INTO agent_action_garments(action_id, garment_id) VALUES(?,?)').run(action.id, recordId)
      return recordId ? { message, recordId } : { message }
    })
  }

  /** One-time move of records kept by older versions in the browser. Existing rows win; garments must be uploaded first. */
  importLegacy(data: z.infer<typeof legacyImportSchema>) {
    return this.transaction(() => {
      const known = new Set((this.db.prepare('SELECT id FROM garments').all() as { id: string }[]).map(row => row.id))
      let outfits = 0, wears = 0, wishlist = 0, plans = 0
      for (const outfit of data.outfits) {
        if (outfit.layers.some(item => !known.has(item.garmentId))) continue
        outfits += Number(this.db.prepare('INSERT OR IGNORE INTO outfits(id, data, updated_at) VALUES(?,?,?)').run(outfit.id, JSON.stringify(outfit), outfit.updatedAt).changes)
      }
      for (const wear of data.wears) wears += Number(this.db.prepare('INSERT OR IGNORE INTO wear_events(id, date, data) VALUES(?,?,?)').run(wear.id, wear.date, JSON.stringify(wear)).changes)
      for (const item of data.wishlist) wishlist += Number(this.db.prepare('INSERT OR IGNORE INTO wishlist(id, data, created_at) VALUES(?,?,?)').run(item.id, JSON.stringify(item), item.createdAt).changes)
      for (const plan of data.plans) {
        if (!this.db.prepare('SELECT 1 FROM outfits WHERE id=?').get(plan.outfitId)) continue
        plans += Number(this.db.prepare('INSERT OR IGNORE INTO plans(date, outfit_id, created_at) VALUES(?,?,?)').run(plan.date, plan.outfitId, plan.createdAt).changes)
      }
      for (const action of data.actions) this.db.prepare('INSERT OR IGNORE INTO agent_actions(id, kind, applied_at) VALUES(?,?,?)').run(action.id, action.kind, action.appliedAt)
      return { outfits, wears, wishlist, plans }
    })
  }
}
