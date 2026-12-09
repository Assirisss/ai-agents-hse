import type { FastifyInstance, FastifyReply } from 'fastify'
import { z, ZodError } from 'zod'
import type { WardrobeImportReport } from '../../../shared/wardrobe-data.js'
import type { SecondBrainWardrobe } from './secondbrain.js'
import { actionSchema, decodePhoto, garmentSchema, legacyImportSchema, outfitSchema, photoFromFile, photoUploadSchema, WardrobeDataError, wishlistSchema } from './store.js'
import type { WardrobeStore } from './store.js'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/)
const params = z.object({ id })
const withPhoto = { bodyLimit: 50_000_000 }

function fail(reply: FastifyReply, error: unknown) {
  if (error instanceof WardrobeDataError) return reply.code(error.status).send({ error: error.message })
  if (error instanceof ZodError) return reply.code(400).send({ error: error.issues[0]?.message && !error.issues[0].message.startsWith('Invalid') ? error.issues[0].message : 'Проверьте данные вещи, образа или покупки.' })
  return reply.code(500).send({ error: 'Не удалось сохранить изменения в гардеробе.' })
}

/** CRUD over the wardrobe database. The browser keeps no copy: every screen reads from here. */
export function registerWardrobeDataRoutes(app: FastifyInstance, store: WardrobeStore, secondBrain?: SecondBrainWardrobe) {
  const base = '/api/wardrobe/data'
  const guarded = <T>(work: (reply: FastifyReply) => Promise<T> | T) => async (_request: unknown, reply: FastifyReply) => {
    try { return await work(reply) } catch (error) { return fail(reply, error) }
  }

  app.get(base, guarded(() => ({ garments: store.garments(), outfits: store.outfits(), wears: store.wears(), wishlist: store.wishlist(), plans: store.plans() })))

  /* Garments and photos */
  app.get(`${base}/garments`, guarded(() => store.garments()))
  app.put(`${base}/garments/:id`, withPhoto, async (request, reply) => {
    try {
      const { id: garmentId } = params.parse(request.params)
      const body = z.object({ garment: garmentSchema, photo: photoUploadSchema.optional(), ifAbsent: z.boolean().optional() }).parse(request.body)
      if (body.garment.id !== garmentId) throw new WardrobeDataError('Идентификатор вещи не совпадает.')
      const photo = body.photo ? await decodePhoto(body.photo) : undefined
      if (body.ifAbsent) {
        if (!photo) throw new WardrobeDataError('Для гардероба нужна фотография вещи.')
        return { added: store.addGarmentIfAbsent(body.garment, photo) }
      }
      const previous = store.garment(garmentId)
      store.saveGarment(previous ? { ...body.garment, createdAt: previous.createdAt, source: previous.source } : body.garment, photo)
      return { added: !previous }
    } catch (error) { return fail(reply, error) }
  })
  app.delete(`${base}/garments/:id`, async (request, reply) => {
    try { store.removeGarment(params.parse(request.params).id); return reply.code(204).send() } catch (error) { return fail(reply, error) }
  })
  for (const collection of ['garments', 'wishlist'] as const) app.get(`${base}/${collection}/:id/photo/:variant`, async (request, reply) => {
    const parsed = z.object({ id, variant: z.enum(['display', 'original']) }).safeParse(request.params)
    const file = parsed.success ? store.photoFile(parsed.data.id, parsed.data.variant, collection) : null
    if (!file) return reply.code(404).send({ error: 'Фотография не найдена.' })
    // The URL carries the photo version, so the browser may keep it as long as it likes.
    return reply.type(file.type).header('Cache-Control', 'private, max-age=31536000, immutable').header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox").send(file.bytes)
  })

  /* Outfits, wear history and plans */
  app.get(`${base}/outfits`, guarded(() => store.outfits()))
  app.put(`${base}/outfits/:id`, { bodyLimit: 200_000 }, async (request, reply) => {
    try {
      const outfit = outfitSchema.parse(request.body)
      if (outfit.id !== params.parse(request.params).id) throw new WardrobeDataError('Идентификатор образа не совпадает.')
      store.saveOutfit(outfit)
      return outfit
    } catch (error) { return fail(reply, error) }
  })
  app.delete(`${base}/outfits/:id`, async (request, reply) => {
    try { store.removeOutfit(params.parse(request.params).id); return reply.code(204).send() } catch (error) { return fail(reply, error) }
  })
  app.get(`${base}/wears`, guarded(() => store.wears()))
  app.post(`${base}/wears`, async (request, reply) => {
    try {
      const body = z.object({ outfitId: id, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(request.body)
      return store.recordWear(body.outfitId, body.date)
    } catch (error) { return fail(reply, error) }
  })
  app.delete(`${base}/wears`, async (request, reply) => {
    try { store.removeWear(z.object({ id: z.string().min(1).max(4000) }).parse(request.query).id); return reply.code(204).send() } catch (error) { return fail(reply, error) }
  })
  app.get(`${base}/plans`, guarded(() => store.plans()))
  app.put(`${base}/plans/:date`, async (request, reply) => {
    try {
      const { date } = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(request.params)
      store.setPlan(date, z.object({ outfitId: id.nullable() }).parse(request.body).outfitId)
      return { date }
    } catch (error) { return fail(reply, error) }
  })

  /* Wishlist */
  app.get(`${base}/wishlist`, guarded(() => store.wishlist()))
  app.put(`${base}/wishlist/:id`, withPhoto, async (request, reply) => {
    try {
      const { photo, importIfAbsent, ...item } = wishlistSchema.extend({ photo: photoUploadSchema.optional(), importIfAbsent: z.boolean().optional() }).parse(request.body)
      if (item.id !== params.parse(request.params).id) throw new WardrobeDataError('Идентификатор покупки не совпадает.')
      return store.saveWishlistItem(item, photo ? await decodePhoto(photo) : undefined, importIfAbsent)
    } catch (error) { return fail(reply, error) }
  })
  app.delete(`${base}/wishlist/:id`, async (request, reply) => {
    try { store.removeWishlistItem(params.parse(request.params).id); return reply.code(204).send() } catch (error) { return fail(reply, error) }
  })
  app.post(`${base}/wishlist/:id/purchase`, withPhoto, async (request, reply) => {
    try {
      const body = z.object({ garment: garmentSchema, photo: photoUploadSchema }).parse(request.body)
      return store.purchase(params.parse(request.params).id, body.garment, await decodePhoto(body.photo))
    } catch (error) { return fail(reply, error) }
  })

  app.get('/api/wardrobe/agent/attachments/:id', async (request, reply) => {
    const image = store.productImage(params.parse(request.params).id)
    if (!image) return reply.code(404).send({ error: 'Фото товара больше недоступно.' })
    return reply.type(image.type).header('X-Content-Type-Options', 'nosniff').send(Buffer.from(image.bytes))
  })

  /* Stylist cards */
  app.post(`${base}/actions`, withPhoto, async (request, reply) => {
    try {
      const action = actionSchema.parse(request.body)
      const upload = 'photo' in action ? action.photo : undefined
      return { message: store.applyAction(action, upload ? await decodePhoto(upload) : undefined) }
    } catch (error) { return fail(reply, error) }
  })

  /* One-time move of records an older version kept in the browser. */
  app.post(`${base}/import/legacy`, { bodyLimit: 10_000_000 }, async (request, reply) => {
    try { return store.importLegacy(legacyImportSchema.parse(request.body)) } catch (error) { return fail(reply, error) }
  })

  /* SecondBrain: the server copies items and photos straight into the database. */
  app.post(`${base}/import/secondbrain`, async (_request, reply) => {
    if (!secondBrain?.configured) return reply.code(404).send({ error: 'Гардероб SecondBrain на этом компьютере не найден.' })
    const report: WardrobeImportReport = { added: 0, skipped: 0, failed: [] }
    const now = Date.now()
    const items = secondBrain.list().items
    for (const [index, item] of items.entries()) {
      if (store.hasSource('secondbrain', item.sourceId)) { report.skipped++; continue }
      try {
        const file = secondBrain.photo(item.sourceId)
        if (!file) throw new WardrobeDataError('нет фотографии')
        // SecondBrain ids grow with time, so later items count as newer.
        const at = new Date(now - (items.length - index) * 1000).toISOString()
        const garment = garmentSchema.parse({ id: `sb-${item.sourceId}`, name: item.name, category: item.category, color: item.color, season: item.season,
          brand: item.brand, notes: item.notes, priceMinor: item.priceMinor, source: { kind: 'secondbrain', id: item.sourceId }, createdAt: at, updatedAt: at })
        if (store.addGarmentIfAbsent(garment, await photoFromFile(file.bytes, file.cutout ? 'background-removed' : 'original'))) report.added++
        else report.skipped++
      } catch (error) {
        report.failed.push({ sourceId: item.sourceId, reason: error instanceof Error ? error.message.slice(0, 200) : 'ошибка' })
      }
    }
    return report
  })
}
