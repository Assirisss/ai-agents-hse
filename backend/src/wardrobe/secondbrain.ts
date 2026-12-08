import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { WardrobeCategory, WardrobeGarmentDraft } from '../../../shared/wardrobe-agent.js'
import type { SecondBrainGarment, SecondBrainImport } from '../../../shared/wardrobe-context.js'

type Row = {
  id: number; name: string | null; category: string | null; color: string | null; seasons: string | null
  brand: string | null; price: number | null; material: string | null; notes: string | null
  original: string | null; cutout: string | null; cutout_state: string | null
}

const norm = (value: string | null | undefined) => (value ?? '').toLocaleLowerCase('ru').replaceAll('ё', 'е').trim()

export function mapCategory(category: string | null, name: string | null): WardrobeCategory {
  const text = `${norm(category)} ${norm(name)}`
  if (/верхн|куртк|пальто|бомбер|парк|пуховик|харрингтон|ветровк|плащ|тренч/.test(text)) return 'outerwear'
  if (/джинс|брюк|штан|шорт|юбк|чинос|карго|баллон/.test(text)) return 'bottoms'
  if (/обув|кед|кроссов|ботин|челси|лофер|туфл|сапог/.test(text)) return 'shoes'
  if (/сумк|рюкзак|шопер|тоут/.test(text)) return 'bags'
  if (/аксессуар|час|ремен|шарф|шапк|кепк|очк|перчат|украшен/.test(text)) return 'accessories'
  if (/плать|комбинезон/.test(text)) return 'dresses'
  return 'tops'
}

const colorRules: [RegExp, WardrobeGarmentDraft['color']][] = [
  [/черн/, 'black'], [/бел/, 'white'], [/молоч|кремов|беж|песоч|экрю|слонов/, 'beige'],
  [/сер|графит|меланж|антрацит/, 'grey'], [/коричн|шоколад|кэмел|терракот|рыж/, 'brown'],
  [/син|голуб|индиго|деним/, 'blue'], [/зелен|олив|хаки|изумруд|мят/, 'green'],
  [/красн|бордов|вишн/, 'red'], [/розов/, 'pink'], [/желт|горчич/, 'yellow'], [/фиолет|сирен|лилов/, 'purple'],
]
export function mapColor(color: string | null): WardrobeGarmentDraft['color'] {
  const text = norm(color)
  return colorRules.find(([rule]) => rule.test(text))?.[1] ?? 'multicolor'
}

/** SecondBrain stores a list of seasons; the catalogue keeps the one that best describes warmth. */
export function mapSeason(raw: string | null): WardrobeGarmentDraft['season'] {
  let list: string[] = []
  try { list = (JSON.parse(raw ?? '[]') as unknown[]).map(value => norm(String(value))) } catch { list = [] }
  const has = (season: string) => list.some(value => value.startsWith(season))
  if (has('зим') && !has('лет')) return 'winter'
  if (has('лет') && !has('зим') && list.length <= 2) return 'summer'
  if (has('осен') && has('весн') && list.length === 2) return 'autumn'
  return 'all'
}

export function mapRow(row: Row): SecondBrainGarment {
  const notes = [row.material ? `Материал: ${row.material}` : '', row.notes ?? ''].filter(Boolean).join('. ')
  return {
    sourceId: row.id,
    name: (row.name ?? 'Вещь без названия').trim().slice(0, 100),
    category: mapCategory(row.category, row.name),
    color: mapColor(row.color),
    season: mapSeason(row.seasons),
    brand: (row.brand ?? '').trim().slice(0, 80),
    notes: notes.slice(0, 1000),
    priceMinor: row.price && row.price > 0 ? Math.round(row.price * 100) : null,
    hasCutout: row.cutout_state === 'done' && !!row.cutout,
  }
}

const fileName = /^[a-zA-Z0-9_-]{1,100}\.(png|jpe?g|webp)$/

/** Reads the owner's local SecondBrain wardrobe. Nothing is copied unless the browser asks for it. */
export class SecondBrainWardrobe {
  constructor(private readonly directory = process.env.WARDROBE_SECONDBRAIN_DIR || join(homedir(), '.wardrobe')) {}
  get configured() { return existsSync(join(this.directory, 'wardrobe.sqlite')) }

  private rows(): Row[] {
    const database = new DatabaseSync(join(this.directory, 'wardrobe.sqlite'), { readOnly: true })
    try {
      return database.prepare(`SELECT id, name, category, color, seasons, brand, price, material, notes, original, cutout, cutout_state
        FROM items WHERE coalesce(status, 'keep') NOT IN ('sold', 'donated', 'archived', 'gone') ORDER BY id`).all() as Row[]
    } finally { database.close() }
  }

  list(): SecondBrainImport {
    if (!this.configured) return { configured: false, items: [] }
    return { configured: true, items: this.rows().filter(row => row.cutout || row.original).map(mapRow) }
  }

  photo(id: number): { bytes: Buffer; type: string; cutout: boolean } | null {
    if (!this.configured) return null
    const row = this.rows().find(item => item.id === id)
    if (!row) return null
    const candidates = [
      row.cutout_state === 'done' && row.cutout ? join(this.directory, 'photos', 'cutouts', row.cutout) : null,
      row.original ? join(this.directory, 'photos', 'originals', row.original) : null,
    ]
    for (const [index, path] of candidates.entries()) {
      const name = index === 0 ? row.cutout : row.original
      if (!path || !name || !fileName.test(name) || !existsSync(path)) continue
      const extension = name.split('.').pop()!.toLowerCase()
      return { bytes: readFileSync(path), type: extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg', cutout: index === 0 }
    }
    return null
  }
}

export function registerSecondBrainRoutes(app: FastifyInstance, source: SecondBrainWardrobe) {
  app.get('/api/wardrobe/import/secondbrain', async (_request, reply) => {
    try { return source.list() }
    catch { return reply.code(500).send({ error: 'Не удалось прочитать гардероб SecondBrain.' }) }
  })
  app.get('/api/wardrobe/import/secondbrain/photos/:id', async (request, reply) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(request.params)
    const photo = source.photo(id)
    if (!photo) return reply.code(404).send({ error: 'Фотография вещи не найдена.' })
    return reply.type(photo.type).send(photo.bytes)
  })
}
