import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { Product } from '../../../shared/health.js'
import type { HealthService } from '../health/service.js'
import type { PlanningService } from '../planning/service.js'
import { addDays, atLocalTime } from '../planning/time.js'
import type { ResearchService } from '../research/service.js'
import { garmentSchema, legacyImportSchema, photoFromFile, type WardrobeStore } from '../wardrobe/store.js'
import { profile } from './guard.js'

export const timeZone = 'Europe/Moscow'
const notes = 'Синтетические данные стенда Graphite для проекта «Маяк».'
const meetings = ['Репетиция проекта «Маяк»', 'Проверка демонстрации «Маяка»', 'Презентация проекта «Маяк»']

export function seedPlanning(service: PlanningService, dates: string[]) {
  service.store.transaction(() => {
    service.createTask(profile, { title: 'Проверить слайды «Маяка» (демо)', notes, project: 'Маяк', due: addDays(dates[0], -1), durationMinutes: 45 })
    dates.forEach((date, index) => {
      service.createEvent(profile, { title: meetings[index] + ' (демо)', description: notes, calendarId: null,
        start: atLocalTime(date, '15:00', timeZone).toISOString(), end: atLocalTime(date, '16:00', timeZone).toISOString() })
    })
  })
}

export async function seedHealth(service: HealthService, date: string) {
  const yogurt = await service.save(profile, 'products', { name: 'Йогурт без добавок', brand: 'Демо', per100: { calories: 73, protein: 8, fat: 3, carbs: 3.5 } }) as Product
  const oats = await service.save(profile, 'products', { name: 'Овсяные хлопья', brand: 'Демо', per100: { calories: 350, protein: 12, fat: 6, carbs: 62 } }) as Product
  await service.save(profile, 'meals', { date, kind: 'breakfast', name: 'Йогурт с овсяными хлопьями (демо)', note: notes,
    items: [{ id: randomUUID(), productId: yogurt.id, grams: 100 }, { id: randomUUID(), productId: oats.id, grams: 50 }] })
  for (const [offset, minutes] of [[-3, 25], [-1, 35]]) {
    await service.save(profile, 'workouts', { name: 'Прогулка перед репетицией (демо)', date: addDays(date, offset), location: 'outdoors', note: notes,
      entries: [{ id: randomUUID(), exerciseId: 'walking', sets: [], minutes, distanceKm: null }] })
  }
}

// Product-style raster illustrations drawn from geometric shapes. There are no personal or stock photos.
const clothing = [
  { name: 'Хвойная рубашка', category: 'tops', color: 'green', x: 24, y: 2, size: 43,
    art: '<path fill="#33594b" d="M86 64l43-22 28 13h86l28-13 43 22 40 101-60 25-22-45v178H128V145l-22 45-60-25Z"/><path fill="#43735f" d="m130 42 48 36-30 23-19-35m142-24-49 36 30 23 20-35"/><path stroke="#254136" stroke-width="4" d="M200 84v239m27-184h38v32h-38z"/><path stroke="#d9ded4" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 24" d="M200 105v168"/>' },
  { name: 'Песочные брюки', category: 'bottoms', color: 'beige', x: 19, y: 40, size: 47,
    art: '<path fill="#bca581" d="M116 52h167l16 97 30 183-100 5-29-166-29 166-99-5 30-183Z"/><path d="M113 68h174m-87 4v72m-54-69-25 49m134-49 25 49M134 150l-38 179m170-179 38 179" fill="none" stroke="#968360" stroke-width="5"/>' },
  { name: 'Графитовые кеды', category: 'shoes', color: 'grey', x: 54, y: 63, size: 34,
    art: '<g transform="rotate(-10 200 200)"><path fill="#454b54" d="M75 170c33-9 51-26 57-67l64 15c18 46 45 47 98 56 26 5 41 18 43 42l-9 16H71l-13-17 4-30z"/><path fill="#e3ded4" d="M58 211h279v18c0 13-15 20-29 20H81c-13 0-23-8-23-20z"/><path stroke="#ddd6cb" stroke-width="5" d="m165 143 53 15m-42 0 57 16m-45-1 56 13"/></g>' },
]

export async function prepareWardrobe(now: Date) {
  const stamp = now.toISOString()
  return Promise.all(clothing.map(async item => {
    const { art, x, y, size, ...data } = item
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 400 400"><rect width="400" height="400" rx="30" fill="#f1eee6"/><ellipse cx="199" cy="350" rx="118" ry="13" fill="#ded7ca"/>${art}</svg>`
    const photo = await photoFromFile(await sharp(Buffer.from(svg)).png().toBuffer(), 'original')
    const garment = garmentSchema.parse({ ...data, id: randomUUID(), season: 'all', brand: '', notes, createdAt: stamp, updatedAt: stamp })
    return { garment, photo, layer: { garmentId: garment.id, x, y, size } }
  }))
}

export function seedWardrobe(store: WardrobeStore, items: Awaited<ReturnType<typeof prepareWardrobe>>, dates: string[], now: Date) {
  for (const { garment, photo } of items) {
    if (!store.addGarmentIfAbsent(garment, photo)) throw new Error('Изменились данные гардероба. Заполнение остановлено.')
  }
  const id = randomUUID(), stamp = now.toISOString()
  // This import path inserts only missing records, including dates with no existing plan.
  const result = store.importLegacy(legacyImportSchema.parse({
    outfits: [{ id, name: 'Репетиция «Маяка» (демо)', notes, layers: items.map(item => item.layer), favorite: true, createdAt: stamp, updatedAt: stamp }],
    plans: dates.map(date => ({ date, outfitId: id, createdAt: stamp })),
  }))
  if (result.outfits !== 1 || result.plans !== dates.length) throw new Error('Изменились планы гардероба. Заполнение остановлено.')
}

export async function seedResearch(research: ResearchService) {
  const title = 'Памятка проекта «Маяк» (демо)'
  const document = await research.upload({ profileId: profile, filename: `mayak-${randomUUID()}.txt`, title,
    content: 'Готовность демонстрации проекта «Маяк» проверяют по трём пунктам: открыть общую сводку, показать черновик встречи и открыть его после подтверждения через календарь. Сигнал готовности — ЛАЗУРЬ-47.' })
  const report = await research.research({ profileId: profile, question: 'Как проверяют готовность демонстрации проекта «Маяк»?',
    sources: ['knowledge'], depth: 'quick', remember: true, allowPrivateToModel: false, saveToKnowledge: 'off', caller: 'defense-demo' })
  if (report.status !== 'completed' || !report.sources.some(source => source.read && source.documentId === document.id)) {
    throw new Error('Исследователь не подтвердил ответ по памятке «Маяка».')
  }
  return { title, reportId: report.researchId }
}
