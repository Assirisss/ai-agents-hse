import type { Occurrence } from '../../../../shared/planning'
import type { WardrobeWeatherDay } from '../../../../shared/wardrobe-context'
import { colors } from './types'
import type { Category, Garment, GarmentColor, OutfitLayer, WearEvent } from './types'

/* ---------- Collage layout ---------- */

export type Role = 'outer' | 'top' | 'layer' | 'bottom' | 'dress' | 'shoes' | 'bag' | 'acc' | 'acc2'
type Slot = { x: number; y: number; size: number }

const roleOfCategory: Record<Category, Role> = { outerwear: 'outer', tops: 'top', bottoms: 'bottom', dresses: 'dress', shoes: 'shoes', bags: 'bag', accessories: 'acc' }
/** Clothes only: bigger pieces that overlap like a flat lay. */
const COMPACT: Partial<Record<Role, Slot>> = {
  outer: { x: 3, y: 6, size: 47 }, top: { x: 45, y: 3, size: 48 }, layer: { x: 57, y: 14, size: 36 },
  bottom: { x: 27, y: 45, size: 50 }, dress: { x: 42, y: 4, size: 54 },
}
const FULL: Record<Role, Slot> = {
  outer: { x: 2, y: 3, size: 40 }, top: { x: 34, y: 2, size: 36 }, layer: { x: 62, y: 8, size: 30 },
  bottom: { x: 30, y: 38, size: 38 }, dress: { x: 32, y: 4, size: 46 }, shoes: { x: 63, y: 66, size: 31 },
  bag: { x: 67, y: 38, size: 28 }, acc: { x: 6, y: 70, size: 22 }, acc2: { x: 7, y: 48, size: 18 },
}
/** Paint order: later pieces sit on top. */
const ORDER: Role[] = ['layer', 'outer', 'top', 'dress', 'bottom', 'bag', 'shoes', 'acc2', 'acc']

const clampLayer = (layer: OutfitLayer): OutfitLayer => {
  const size = Math.max(15, Math.min(65, layer.size))
  return { ...layer, size, x: Math.max(0, Math.min(100 - size, layer.x)), y: Math.max(0, Math.min(100 - size, layer.y)) }
}

export function roleFor(category: Category) { return roleOfCategory[category] }

/** Lays garments out on a square board by their role, so any combination reads as an outfit. */
export function arrangeLook(ids: string[], garments: Garment[]): OutfitLayer[] {
  const catalog = new Map(garments.map(item => [item.id, item]))
  const used = new Set<Role>()
  const placed: { id: string; role: Role | null }[] = []
  for (const id of [...new Set(ids)].filter(value => catalog.has(value)).slice(0, 20)) {
    let role: Role | null = roleOfCategory[catalog.get(id)!.category]
    if (used.has(role)) role = role === 'top' || role === 'outer' ? (used.has('layer') ? null : 'layer') : role === 'acc' && !used.has('acc2') ? 'acc2' : null
    if (role) used.add(role)
    placed.push({ id, role })
  }
  const compact = placed.every(item => item.role && item.role in COMPACT)
  const slots = compact ? COMPACT : FULL
  const hasOuter = used.has('outer')
  const ordered = [...placed].sort((a, b) => (a.role ? ORDER.indexOf(a.role) : 99) - (b.role ? ORDER.indexOf(b.role) : 99))
  let spare = 0
  return ordered.map(({ id, role }) => {
    const slot = !role ? { x: 8 + (spare++ % 4) * 20, y: 72, size: 18 } : !hasOuter && role === 'top' ? slots.outer! : slots[role] ?? FULL[role]
    return clampLayer({ garmentId: id, x: slot.x, y: slot.y, size: slot.size })
  })
}

/* ---------- Garment features ---------- */

const text = (item: Garment) => `${item.name} ${item.notes} ${item.brand}`.toLocaleLowerCase('ru').replaceAll('ё', 'е')

export function warmth(item: Garment): number {
  const t = text(item)
  let value: number
  if (item.category === 'outerwear') value = /пуховик|парк|зимн|дублен|шуб|утепл|пух/.test(t) ? 3 : /пальто|кожан/.test(t) ? 2.2 : /харрингтон|ветровк|рубашк|плащ|тренч|джинсов/.test(t) ? 1.4 : 1.8
  else if (item.category === 'tops') value = /свитер|джемпер|водолазк|кардиган|трикотаж|полумолни|флис|вязан|шерст/.test(t) ? 2 : /худи|свитшот|толстовк/.test(t) ? 1.7 : /рубашк|лонгслив|поло/.test(t) ? 1 : /футболк|майк|топ/.test(t) ? .5 : 1.2
  else if (item.category === 'bottoms') value = /шорт|льнян|лен\b/.test(t) ? 0 : /шерст|вельвет|утепл|флис/.test(t) ? 2 : 1
  else if (item.category === 'shoes') value = /ботин|сапог|челси|зимн|мех/.test(t) ? 2 : /сандал|шлепк|босонож/.test(t) ? 0 : 1
  else value = /шарф|шапк|перчат|варежк/.test(t) ? 2 : 1
  if (item.season === 'winter') value += .3
  if (item.season === 'summer') value -= .4
  return value
}

export function formality(item: Garment): number {
  const t = text(item)
  if (/пиджак|блейзер|костюм|галстук|стрелк|классич|оксфорд|дерби/.test(t)) return 2
  if (/худи|свитшот|толстовк|спортив|карго|баллон|принт|надпис|кед|кроссов|футболк|джогер|sport/.test(t)) return -1
  if (/рубашк|брюк|водолазк|пальто|лофер|челси|кашемир|шерст|поло|чинос|полумолни|харрингтон|замш|кожан/.test(t)) return 1
  return 0
}

const NEUTRAL = new Set<GarmentColor>(['black', 'white', 'grey', 'beige', 'brown', 'blue'])
const colorWord: Record<GarmentColor, string> = {
  black: 'чёрный', white: 'белый', grey: 'серый', beige: 'бежевый', brown: 'коричневый', blue: 'синий', green: 'зелёный',
  red: 'красный', pink: 'розовый', yellow: 'жёлтый', purple: 'фиолетовый', multicolor: 'разноцветный',
}
export const colorHex = (color: GarmentColor) => colors[color].value ?? 'conic-gradient(#d9bd65, #bc514c, #9b83ad, #52769d, #6c7c59, #d9bd65)'

export function paletteText(items: Garment[]) {
  const words = [...new Set(items.map(item => colorWord[item.color]))]
  if (!words.length) return ''
  const head = words[0][0].toUpperCase() + words[0].slice(1)
  return words.length === 1 ? `${head}, тон в тон` : `${[head, ...words.slice(1, -1)].join(', ')} и ${words.at(-1)}`
}

/* ---------- Wear statistics ---------- */

export type WearStat = { days: number; lastDate: string | null; sinceDays: number | null }
export function wearStatsMap(garments: Garment[], events: WearEvent[], today: string): Map<string, WearStat> {
  const dates = new Map<string, Set<string>>()
  for (const event of events) for (const item of event.garments) {
    if (!dates.has(item.id)) dates.set(item.id, new Set())
    dates.get(item.id)!.add(event.date)
  }
  return new Map(garments.map(item => {
    const worn = [...(dates.get(item.id) ?? [])].filter(date => date <= today).sort()
    const lastDate = worn.at(-1) ?? null
    return [item.id, { days: worn.length, lastDate, sinceDays: lastDate ? daysBetween(lastDate, today) : null }]
  }))
}
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)
}
/** Never worn first (oldest in the wardrobe first), then by the longest pause. */
export function forgotten(garments: Garment[], stats: Map<string, WearStat>, limit = 4) {
  const sorted = [...garments].filter(item => ['tops', 'bottoms', 'outerwear', 'dresses', 'shoes'].includes(item.category)).sort((a, b) => {
    const sa = stats.get(a.id)?.sinceDays ?? Infinity
    const sb = stats.get(b.id)?.sinceDays ?? Infinity
    return sb - sa || a.createdAt.localeCompare(b.createdAt)
  })
  // One item per category first, so the panel suggests a whole outfit rather than four pairs of jeans.
  const picked: Garment[] = []
  for (const item of sorted) if (picked.length < limit && !picked.some(other => other.category === item.category)) picked.push(item)
  for (const item of sorted) if (picked.length < limit && !picked.includes(item)) picked.push(item)
  return picked.map(garment => ({ garment, since: stats.get(garment.id)?.sinceDays ?? null }))
}

/* ---------- Day context ---------- */

export type Tone = 'formal' | 'evening' | 'sport' | 'casual'
export type DayContext = { date: string; weather?: WardrobeWeatherDay; events: Occurrence[] }

export function eventTone(title: string): Tone {
  const t = title.toLocaleLowerCase('ru').replaceAll('ё', 'е')
  if (/защит|собеседован|презентац|экзамен|конференц|совещан|выступлен|переговор|комисс|интервью|доклад|встреч с (руковод|научн|клиент|инвест)/.test(t)) return 'formal'
  if (/ужин|свидан|театр|ресторан|вечерин|концерт|(?:^|[^а-я])бар(?![а-я])|кино|день рожд|праздн/.test(t)) return 'evening'
  if (/спорт|трениров|(?:^|[^а-я])зал(?![а-я])|бег|йог|футбол|бассейн|фитнес|пробежк/.test(t)) return 'sport'
  return 'casual'
}
const toneRank: Record<Tone, number> = { formal: 3, evening: 2, sport: 0, casual: 1 }
const toneTarget: Record<Tone, number> = { formal: 1.2, evening: .5, sport: -.6, casual: 0 }

export function keyEvent(events: Occurrence[]) {
  return [...events].sort((a, b) => toneRank[eventTone(b.title)] - toneRank[eventTone(a.title)] || a.start.localeCompare(b.start))[0]
}
export function eventTime(event: Occurrence) {
  return event.allDay ? 'весь день' : new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(new Date(event.start))
}
/** Temperature the body feels across the day, used for layering. */
export function effectiveTemp(weather?: WardrobeWeatherDay) {
  return weather ? Math.round((weather.feelsMin + weather.tMax) / 2) : null
}
function outerNeed(temp: number | null) {
  if (temp === null) return 1.2
  return temp <= -8 ? 3 : temp <= 3 ? 2.2 : temp <= 12 ? 1.6 : temp <= 18 ? 1 : 0
}
function topNeed(temp: number | null) { return temp === null ? 1 : temp <= 5 ? 1.8 : temp <= 15 ? 1 : .5 }
export const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : '0')
export function tempRange(weather: WardrobeWeatherDay) {
  return weather.tMin === weather.tMax ? `${signed(weather.tMax)}°` : `${signed(weather.tMin)}…${signed(weather.tMax)}°`
}

export function weatherAdvice(weather: WardrobeWeatherDay | undefined, garments: Garment[]) {
  if (!weather) return 'Без прогноза ориентируюсь на календарь и гардероб.'
  const need = outerNeed(effectiveTemp(weather))
  const wet = weather.snow ? ' Для снега пригодится закрытая обувь.' : weather.rain ? ' На случай дождя пригодится зонт или непромокаемый слой.' : ''
  if (!need) return `По температуре можно обойтись без верхней одежды.${wet}`
  const distance = (item: Garment) => Math.abs(warmth(item) - need) + Math.max(0, need - warmth(item))
  const outer = garments.filter(item => item.category === 'outerwear').sort((a, b) => distance(a) - distance(b))[0]
  if (!outer) return `По прогнозу пригодится верхняя одежда. В гардеробе эта категория пока пуста.${wet}`
  const layer = warmth(outer) < need - .3 ? ' Для долгой прогулки может понадобиться более тёплый слой.' : ''
  return `Из гардероба можно взять «${outer.name}».${layer}${wet}`
}

/* ---------- Suggestions ---------- */

export type Reason = { kind: 'Событие' | 'Погода' | 'Цвет' | 'Ротация' | 'Пробел'; text: string }
export type Suggestion = {
  key: string; name: string; vibe: string; garmentIds: string[]
  reasons: Reason[]; fits: { time: string; title: string; fit: string }[]
}
type Combo = { top?: Garment; bottom?: Garment; dress?: Garment; outer?: Garment }
type Weights = { rotation: number; accent: number; warm: number }

const comboKey = (ids: string[]) => JSON.stringify([...new Set(ids)].sort())

function itemsOf(combo: Combo) { return [combo.outer, combo.top, combo.dress, combo.bottom].filter((item): item is Garment => !!item) }

const baseCategories: ReadonlySet<Category> = new Set(['tops', 'bottoms', 'dresses'])

export function hasOutfitBase(items: Garment[]) {
  const categories = new Set(items.map(item => item.category))
  return categories.has('dresses') || (categories.has('tops') && categories.has('bottoms'))
}

function outfitFormality(items: Garment[]) {
  let sum = 0, weight = 0
  for (const item of items) {
    const contribution = item.category === 'outerwear' ? .5 : baseCategories.has(item.category) ? 1 : 0
    sum += contribution * formality(item)
    weight += contribution
  }
  return sum / Math.max(1, weight)
}

function scoreCombo(combo: Combo, target: number, temp: number | null, stats: Map<string, WearStat>, weights: Weights, rain: boolean) {
  const items = itemsOf(combo)
  let score = 0
  score -= 1.6 * Math.abs(outfitFormality(items) - target)
  const need = outerNeed(temp)
  if (need > 0) {
    if (!combo.outer) score -= 2.6 * need
    else score -= 1.3 * Math.max(0, need - warmth(combo.outer)) + .7 * Math.max(0, warmth(combo.outer) - need - 1)
  } else if (combo.outer && !rain) score -= 1.4
  const upper = combo.top ?? combo.dress
  if (upper) score -= 1.1 * Math.max(0, topNeed(temp) - warmth(upper))
  for (const item of items) {
    if (temp !== null && item.season === 'summer' && temp < 8) score -= 2.5
    if (temp !== null && item.season === 'winter' && temp > 18) score -= 2
  }
  const palette = items.map(item => item.color)
  const accents = palette.filter(color => !NEUTRAL.has(color)).length
  score -= accents > 1 ? 1.2 * (accents - 1) : 0
  score += weights.accent * Math.min(accents, 1)
  const distinct = new Set(palette).size
  score += distinct === 1 ? (palette[0] === 'black' ? -.1 : -.6) : distinct <= 3 ? .4 : 0
  for (const item of items) {
    const since = stats.get(item.id)?.sinceDays
    if (since === null || since === undefined) score += .25 * weights.rotation
    else if (since <= 1) score -= 1.2
    else score += Math.min(since, 30) / 30 * .6 * weights.rotation
  }
  if (combo.outer && weights.warm) score += weights.warm * warmth(combo.outer) + weights.warm * .5 * (upper ? warmth(upper) : 0)
  return score
}

function pickExtra(pool: Garment[], current: Garment[], temp: number | null, stats: Map<string, WearStat>) {
  if (!pool.length) return undefined
  const form = current.reduce((sum, item) => sum + formality(item), 0) / Math.max(1, current.length)
  const hasAccent = current.some(item => !NEUTRAL.has(item.color))
  return [...pool].sort((a, b) => {
    const s = (item: Garment) => -Math.abs(formality(item) - form) - (hasAccent && !NEUTRAL.has(item.color) ? 1 : 0)
      + (temp !== null && temp <= 3 ? warmth(item) * .6 : 0) + Math.min(stats.get(item.id)?.sinceDays ?? 20, 30) / 60
    return s(b) - s(a)
  })[0]
}

function describe(items: Garment[], strategy: string, ctx: DayContext, stats: Map<string, WearStat>): Omit<Suggestion, 'key' | 'garmentIds' | 'name'> {
  const reasons: Reason[] = []
  const outer = items.filter(item => item.category === 'outerwear').sort((a, b) => warmth(b) - warmth(a))[0]
  const form = outfitFormality(items)
  const fits = ctx.events.map(event => {
    const tone = eventTone(event.title)
    let fit: string
    if (tone === 'formal') fit = form >= .5 ? 'У комплекта более строгий силуэт' : 'Для делового дресс-кода может понадобиться более строгий комплект'
    else if (tone === 'evening') fit = form >= .5 ? 'Сдержанный комплект для вечера' : 'Повседневный комплект для неформального вечера'
    else if (tone === 'sport') fit = 'Если нужна спортивная форма, возьми её отдельно'
    else fit = form >= .5 ? 'Комплект с более строгой основой' : 'Повседневный комплект'
    return { time: eventTime(event), title: event.title, fit }
  })
  const key = keyEvent(ctx.events)
  if (key) {
    const fit = fits[ctx.events.indexOf(key)]
    const time = key.allDay ? '' : ` в ${fit.time}`
    const base = items.filter(item => baseCategories.has(item.category)).map(item => `«${item.name}»`)
    const composition = base.length ? ` Основа комплекта — ${new Intl.ListFormat('ru').format(base)}.` : ''
    reasons.push({ kind: 'Событие', text: `«${fit.title}»${time}.${composition}` })
  }
  if (ctx.weather) {
    const temp = effectiveTemp(ctx.weather)
    const need = outerNeed(temp)
    const wet = ctx.weather.snow ? ', снег' : ctx.weather.rain ? ', дождь' : ''
    const head = `${tempRange(ctx.weather)}${wet}`
    reasons.push({ kind: 'Погода', text: outer
      ? `${head}. Верхний слой — «${outer.name}».${warmth(outer) < need - .3 ? ' Для долгой прогулки может понадобиться более тёплый слой.' : ''}`
      : `${head}. ${need > 0 ? 'В комплекте нет верхней одежды, а по прогнозу она пригодится.' : 'По температуре можно обойтись без верхней одежды.'}` })
  }
  const accents = [...new Set(items.map(item => item.color).filter(color => !NEUTRAL.has(color)))]
  const vibe = paletteText(items)
  reasons.push({ kind: 'Цвет', text: `${vibe}. ${accents.length === 0 ? 'Спокойная гамма.' : accents.length === 1 ? `Цветовой акцент — ${colorWord[accents[0]]}.` : 'Несколько цветовых акцентов.'}` })
  const rotated = items.map(item => ({ item, since: stats.get(item.id)?.sinceDays ?? null })).filter(entry => entry.since === null || entry.since >= 14)
  if (strategy === 'rotation' && rotated.length) {
    const first = rotated[0]
    reasons.push({ kind: 'Ротация', text: first.since === null ? `${first.item.name}: ещё ни разу не отмечал в выходах` : `${first.item.name} лежит ${first.since} дн.` })
  }
  if (!items.some(item => item.category === 'shoes')) reasons.push({ kind: 'Пробел', text: 'Обувь нужно подобрать отдельно.' })
  return { vibe, reasons, fits }
}

export function describeSavedLook(name: string, items: Garment[], ctx: DayContext, stats: Map<string, WearStat>): Suggestion {
  const garmentIds = items.map(item => item.id)
  return { key: comboKey(garmentIds), name, garmentIds, ...describe(items, 'saved', ctx, stats) }
}

const names: Record<Tone, [string, string]> = {
  formal: ['Строго, но живо', 'Собранно и спокойно'],
  evening: ['Вечер без усилий', 'Почти вечерний'],
  sport: ['Удобно в дорогу', 'Легко и практично'],
  casual: ['Спокойный день', 'Городской базовый'],
}

const spareNames = ['Тихая классика', 'Мягкие слои', 'Без лишнего', 'Свободный ритм', 'Тёплая база', 'Цельный силуэт', 'Городской базовый']
/** A name not yet taken in this batch, so a planned week does not read as seven identical days. */
export function uniqueLookName(name: string, taken: Set<string>) {
  const picked = [name, ...spareNames].find(candidate => !taken.has(candidate)) ?? name
  taken.add(picked)
  return picked
}

/** Up to three explainable looks for one day from the real wardrobe. */
export function suggestLooks(garments: Garment[], ctx: DayContext, stats: Map<string, WearStat>, skip: Set<string> = new Set(), count = 3): Suggestion[] {
  const by = (category: Category) => garments.filter(item => item.category === category)
  const [tops, bottoms, outers, dresses] = [by('tops'), by('bottoms'), by('outerwear'), by('dresses')]
  if (!(tops.length && bottoms.length) && !dresses.length) return []
  const key = keyEvent(ctx.events)
  const tone = key ? eventTone(key.title) : 'casual'
  const target = toneTarget[tone]
  const temp = effectiveTemp(ctx.weather)
  const rain = !!(ctx.weather?.rain || ctx.weather?.snow)
  const cold = temp !== null && temp <= 5
  const shoes = by('shoes').filter(item => !cold || warmth(item) >= 1)
  const accessories = by('accessories')
  const bags = cold ? [] : by('bags')
  const combos: Combo[] = []
  for (const outer of [undefined, ...outers]) {
    for (const top of tops) for (const bottom of bottoms) combos.push({ outer, top, bottom })
    for (const dress of dresses) combos.push({ outer, dress })
  }
  const strategies: { id: string; weights: Weights; name: string }[] = [
    { id: 'best', weights: { rotation: 1, accent: 0, warm: 0 }, name: names[tone][0] },
    { id: 'rotation', weights: { rotation: 3.5, accent: 0, warm: 0 }, name: 'Вернуть в оборот' },
    cold ? { id: 'warm', weights: { rotation: .5, accent: 0, warm: .9 }, name: 'Если похолодает' } : { id: 'bold', weights: { rotation: .5, accent: 1.1, warm: 0 }, name: 'Смелее по цвету' },
    { id: 'alt', weights: { rotation: 1.5, accent: .3, warm: 0 }, name: names[tone][1] },
  ]
  const chosen: Suggestion[] = []
  const takenNames = new Set<string>()
  const excluded = new Set(skip)
  const combinations = new Map<Combo, { items: Garment[]; ids: string[]; key: string }>()
  for (const strategy of strategies) {
    if (chosen.length >= count) break
    const ranked = combos.map(combo => ({ combo, score: scoreCombo(combo, target, temp, stats, strategy.weights, rain) })).sort((a, b) => b.score - a.score)
    let pick: { items: Garment[]; ids: string[]; key: string } | undefined
    for (const { combo } of ranked) {
      let candidate = combinations.get(combo)
      if (!candidate) {
        const main = itemsOf(combo)
        const extras = [shoes, accessories, bags].map(pool => pickExtra(pool, main, temp, stats)).filter((item): item is Garment => !!item)
        const items = [...main, ...extras]
        const ids = items.map(item => item.id)
        candidate = { items, ids, key: comboKey(ids) }
        combinations.set(combo, candidate)
      }
      if (excluded.has(candidate.key)) continue
      pick ??= candidate
      const distinct = chosen.every(previous => candidate.ids.filter(id => !previous.garmentIds.includes(id)).length >= 2)
      if (distinct) { pick = candidate; break }
    }
    if (!pick) continue
    excluded.add(pick.key)
    const explanation = describe(pick.items, strategy.id, ctx, stats)
    const matchesName = strategy.id === 'rotation' ? explanation.reasons.some(reason => reason.kind === 'Ротация')
      : strategy.id === 'bold' ? pick.items.some(item => !NEUTRAL.has(item.color))
      : strategy.id === 'warm' ? pick.items.some(item => item.category === 'outerwear' && warmth(item) >= outerNeed(temp) - .3)
      : true
    const name = uniqueLookName(matchesName ? strategy.name : names[tone][1], takenNames)
    chosen.push({ key: pick.key, name, garmentIds: pick.ids, ...explanation })
  }
  return chosen
}

/** Fills the missing roles of a look with the best matching garments. */
export function completeLook(ids: string[], garments: Garment[], ctx?: DayContext, stats: Map<string, WearStat> = new Map()) {
  const catalog = new Map(garments.map(item => [item.id, item]))
  const current = ids.map(id => catalog.get(id)).filter((item): item is Garment => !!item)
  const have = new Set(current.map(item => item.category))
  const temp = effectiveTemp(ctx?.weather)
  const added: Garment[] = []
  const missing: Category[] = []
  const wanted: Category[] = have.has('dresses') ? ['outerwear', 'shoes', 'accessories'] : ['outerwear', 'tops', 'bottoms', 'shoes', 'accessories']
  for (const category of wanted) {
    if (have.has(category) || (category === 'outerwear' && outerNeed(temp) === 0)) continue
    const pick = pickExtra(garments.filter(item => item.category === category && !ids.includes(item.id)), [...current, ...added], temp, stats)
    if (pick) added.push(pick)
    else if (category === 'shoes' || category === 'accessories') missing.push(category)
  }
  return { added, missing }
}

export function missingCategories(garments: Garment[]) {
  const core: Category[] = ['tops', 'bottoms', 'outerwear', 'shoes', 'accessories', 'bags']
  const have = new Set(garments.map(item => item.category))
  return { missing: core.filter(category => !have.has(category)), filled: core.filter(category => have.has(category)).length, total: core.length }
}
