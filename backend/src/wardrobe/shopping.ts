import type { WardrobeCategory, WardrobeGarmentDraft } from '../../../shared/wardrobe-agent.js'
import { colorsOfWord, words } from './search.js'

const garmentTypes = [
  ['tops', 'футболка', /футболк|\bt[ -]?shirt/iu],
  ['tops', 'поло', /(?<!\p{L})поло(?!\p{L})|\bpolo\b/iu],
  ['tops', 'рубашка', /рубаш|сорочк|(?<![-\p{L}])shirts?\b/iu],
  ['tops', 'блузка', /блуз|\bblouse/iu],
  ['tops', 'кардиган', /кардиган|\bcardigan/iu],
  ['tops', 'свитер', /свитер|джемпер|пуловер|водолазк|\bsweater|\bturtleneck/iu],
  ['tops', 'худи', /худи|толстовк|свитшот|\bhoodie|\bsweatshirt/iu],
  ['bottoms', 'джинсы', /(?<!\p{L})джинс(?:ы|ов|ам|ами|ах)?(?!\p{L})|\bjeans\b/iu],
  ['bottoms', 'брюки', /брюк|чинос|\btrousers|\bpants/iu],
  ['bottoms', 'шорты', /шорт|\bshorts\b/iu],
  ['bottoms', 'юбка', /юбк|\bskirt/iu],
  ['dresses', 'платье', /плать|\bdress(?:es)?\b/iu],
  ['outerwear', 'пальто', /пальто|\b(?:over)?coat\b/iu],
  ['outerwear', 'тренч', /тренч|\btrench/iu],
  ['outerwear', 'куртка', /куртк|\bjacket/iu],
  ['outerwear', 'бомбер', /бомбер|\bbomber/iu],
  ['outerwear', 'пиджак', /пиджак|\bblazer/iu],
  ['shoes', 'кроссовки', /кроссов|кед[ыаи]?\b|\bsneaker|\btrainers/iu],
  ['shoes', 'ботинки', /ботин|\bboots?\b/iu],
  ['shoes', 'лоферы', /лофер|\bloafers?\b/iu],
  ['shoes', 'балетки', /балетк|\bballet flats?/iu],
  ['shoes', 'туфли', /туфл|\bpumps\b/iu],
  ['shoes', 'обувь', /обув|\bshoes\b/iu],
  ['bags', 'сумка', /сумк|кроссбоди|тоут|\b(?:hand|crossbody )?bags?\b/iu],
  ['bags', 'рюкзак', /рюкзак|\bbackpack/iu],
  ['accessories', 'шарф', /шарф|\bscar(?:f|ves)/iu],
  ['accessories', 'ремень', /ремен|ремн|\bbelt/iu],
  ['accessories', 'шапка', /шапк|\bbeanie/iu],
] as const satisfies readonly (readonly [WardrobeCategory, string, RegExp])[]

const facets = {
  material: [['хлопок', /хлоп|\bcotton/iu], ['лён', /л[её]н|льн|\blinen/iu], ['шерсть', /шерст|\bwool/iu], ['деним', /джинсов|деним|\bdenim/iu], ['кожа', /кожан|кож[аиуы]|\bleather/iu], ['замша', /замш|\bsuede/iu]],
  fit: [['свободный крой', /оверсайз|свободн\p{L}* кро|\b(?:oversize|relaxed fit|loose fit)/iu], ['прямой крой', /прям\p{L}* кро|\bregular fit/iu], ['приталенный крой', /притален|\bslim fit/iu]],
  sleeve: [['длинный рукав', /длинн\p{L}*\s+рукав|\blong[ -]sleeve/iu], ['короткий рукав', /коротк\p{L}*\s+рукав|\bshort[ -]sleeve/iu]],
  pattern: [['однотонный', /однотон|без принта|\bsolid colou?r|\bplain\b/iu], ['в клетку', /клет[кч]|\bplaid|\bchecked/iu], ['в полоску', /полос[кч]|\bstriped/iu]],
  gender: [['мужской', /мужск|muzhsk|\bmenswear|\bmen(?:'s)?\b/iu], ['женский', /женск|zhensk|\bwomenswear|\bwomen(?:'s)?\b/iu]],
} as const

const retailNames = [['lamoda.ru', /ламод|\blamoda\b/iu], ['ozon.ru', /озон|\bozon\b/iu], ['wildberries.ru', /вайлдберриз|\bwildberries\b/iu],
  ['ostin.com', /о['’]?стин|\bo['’]?stin\b/iu], ['sela.ru', /\bsela\b/iu], ['zolla.com', /\bzolla\b/iu], ['gloria-jeans.ru', /глория джинс|\bgloria jeans\b/iu],
  ['befree.ru', /бифри|\bbefree\b/iu]] as const

const shades = [
  ['голубой', /голуб|\blight[ -]blue|\bsky[ -]blue/iu], ['тёмно-синий', /т[её]мн\p{L}*[- ]син|\bnavy|\bdark[ -]blue/iu],
  ['оливковый', /оливков|\bolive/iu], ['бордовый', /бордов|бордо|\bburgundy/iu],
  ['графитовый', /графитов|\bcharcoal/iu], ['молочный', /молочн|\boff[ -]white/iu],
] as const

type Color = WardrobeGarmentDraft['color']
type Facet = keyof typeof facets
type ShoppingHistory = readonly { role: 'user' | 'assistant'; content: string }[]
export type ShoppingBudget = { maxMinor: number; currency: 'RUB' | 'USD' | 'EUR' }
export type ClothingShopping = {
  garment: typeof garmentTypes[number]; budget?: ShoppingBudget; color?: Color; requirements: Partial<Record<Facet, string>>
  shade?: string; retailer?: string; children: boolean; excludeUrls: string[]; preferLowerPrice?: boolean
}

const shoppingAction = /(?<!\p{L})(?:найди|поищи|ищи|поискать|где\s+купить|подбери|подбрать|хочу\s+купить|найти|посоветуй|предложи|buy|shop|find)(?!\p{L})/iu
const directSearch = /(?<!\p{L})(?:найди|поищи|ищи|найти|поискать|find)(?!\p{L})/iu
const market = /магазин|маркетплейс|куп(?:ить|лю)|цен[аеуы]|доставк|в интернете|онлайн|в сети|ссылк|покупк|\bshop(?:ping)?\b/iu
const buying = /куп(?:ить|лю)|цен[аеуы]|покупк|\bbuy\b/iu
const closet = /в (?:мо[её]м |сво[её]м )?гардеробе|в (?:мо[её]м |сво[её]м )?шкафу|(?:найди|покажи)\s+(?:мо[юиё]|мои)\s|без интернета|не (?:ищи|надо искать) в интернете|по (?:моему )?фото|похож\p{L}* на (?:моё |мое |эту )?фото/iu
const otherTask = /^(?:добавь|сохрани|запиши|удали|поменяй|измени|покажи историю|что надеть|убери фон|что (?:на|по) фото)(?!\p{L})/iu
const fashionTrend = /тренд|что сейчас модно|тенденц/iu
const children = /детск|для (?:девоч|мальчи|реб[её]н)|\b(?:kids|children|junior)\b/iu
const amountPattern = String.raw`(\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d{1,2})?)\s*(тысяч\p{L}*|тыс\.?|[кk](?!\p{L}))?\s*`
const currencyPattern = String.raw`(₽|руб(?:л\p{L}*)?\.?|rub|\$|usd|доллар\p{L}*|€|eur|евро)`
const ceiling = new RegExp(String.raw`(?:^|[^\p{L}])(?:до|д(?=\s*\d)|не (?:больше|дороже|выше)|максимум|в пределах|в районе|бюджет(?:ом)?(?:\s+в)?\s*[:—-]?|за|under|up to|<=)\s*${amountPattern}${currencyPattern}?(?!\d)`, 'iu')
const namedAmount = new RegExp(String.raw`(?:^|[^\p{N}])${amountPattern}${currencyPattern}`, 'iu')

function budgetIn(message: string): ShoppingBudget | undefined {
  const explicit = (ceiling.exec(message) ?? namedAmount.exec(message))?.slice(1, 4)
  if (!explicit) return
  const [number, scale, symbol] = explicit
  const maxMinor = Math.round(Number(number.replace(/\s/gu, '').replace(',', '.')) * (scale ? 100_000 : 100))
  if (maxMinor <= 0 || maxMinor > 99_999_999_999) return
  const currency = /\$|usd|доллар/iu.test(symbol ?? '') ? 'USD' : /€|eur|евро/iu.test(symbol ?? '') ? 'EUR' : 'RUB'
  return { maxMinor, currency }
}

function modifiers(message: string): Partial<Pick<ClothingShopping, 'color' | 'shade' | 'budget' | 'retailer'>> & Pick<ClothingShopping, 'requirements'> {
  const target = message.split(/\s(?:под|к|с)\s+(?:мо\p{L}*|имеющ\p{L}*|тем\p{L}* что)|(?:сочета\p{L}*\s+с|подо[йх]\p{L}*\s+к)\s+(?:мо\p{L}*)/iu)[0]
  const color = words(target).flatMap(word => colorsOfWord(word) ?? [])[0]
  const shade = shades.find(([, matcher]) => matcher.test(target))?.[0]
  const budget = budgetIn(message)
  const retailer = retailNames.find(([, expression]) => expression.test(message))?.[0]
  const requirements = Object.fromEntries(Object.entries(facets).flatMap(([name, entries]) => {
    const value = entries.find(([, expression]) => expression.test(target))?.[0]
    return value ? [[name, value]] : []
  }))
  return { requirements, ...(color || shade ? { color, shade } : {}), ...(budget && { budget }), ...(retailer && { retailer }) }
}

function explicitShopping(message: string): ClothingShopping | undefined {
  if (closet.test(message) || otherTask.test(message)) return
  const garment = garmentTypes.find(([, , pattern]) => pattern.test(message))
  if (!garment) return
  const options = modifiers(message)
  if (/^(?:найди|поищи|покажи|собери|подбери)\s+(?:свежие\s+|последние\s+|научные\s+)?(?:новост|стать|публикац|исследован|материал[ыо])/iu.test(message)) return
  if (fashionTrend.test(message) && !options.budget && !buying.test(message)) return
  if (!options.budget && !options.retailer && (!shoppingAction.test(message) || fashionTrend.test(message)) && !market.test(message)) return
  if (!options.budget && !options.retailer && !market.test(message) && !directSearch.test(message)) return
  if (/сколько (?:я|мы) (?:потрат|заплат)|сколько ушло|(?:^|\s)(?:купил[аи]?|куплен\p{L}*)(?:\s|$)/iu.test(message)) return
  return { garment, ...options, children: children.test(message), excludeUrls: [] }
}

const more = /^(?:а\s+)?(?:(?:покажи|найди|поищи|подбери|есть ли)\s+)?(?:е[щш][её]|други[еюй]|похожие|что ещ[её]|more)(?!\p{L})/iu
const cheaper = /^(?:а\s+)?(?:(?:можно|найди|покажи|подбери)\s+)?(?:что(?:-нибудь|-то)\s+)?(?:подешевле|дешевле)[.?!]*$/iu
const discuss = /^(?:а\s+)?(?:сравни|почему|чем|что (?:лучше|дешевле)|како[йяе](?: из| вариант| лучше| дешевле| подойд)|какая из|как носить|с чем (?:его |е[её] |их )?носить|с чем сочетать|подойд[её]т ли|котор\p{L}* (?:дешевле|лучше))/iu
const option = /перв|втор|трет|последн|вариант|товар|предложени|эти|эту|этот|его|е[её]|между ними|из них|дешевле|дороже|лучше|с чем (?:носить|сочетать)/iu
const isDiscussion = (message: string) => discuss.test(message) && (option.test(message) || garmentTypes.some(([, , type]) => type.test(message)) || /^[^ ]{1,12}[?!.]*$/u.test(message))

function refineShopping(message: string, previous: ClothingShopping) {
  if (closet.test(message) || otherTask.test(message)) return
  const options = modifiers(message)
  const refinement = /^(?:а|и|лучше|теперь|только|можно|давай|сделай|так(?:ой|ую|ие)|но|что[- ]то|до|не дороже|с|в|на|покажи варианты|подбери варианты)(?:\s|[?!.]|$)/iu.test(message) || message.trim().split(/\s+/u).length <= 3
  if (!more.test(message) && !cheaper.test(message) && !(refinement && (options.color || options.shade || options.budget || options.retailer || Object.keys(options.requirements).length))) return
  const garment = garmentTypes.find(([, , pattern]) => pattern.test(message)) ?? previous.garment
  return { ...previous, ...options, garment, preferLowerPrice: cheaper.test(message), requirements: { ...previous.requirements, ...options.requirements } }
}

function shoppingConversation(history: ShoppingHistory) {
  let active: ClothingShopping | undefined
  let urls: string[] = []
  let productIds: string[] = []
  for (const turn of history) {
    if (turn.role === 'user') {
      const text = turn.content.split('\nИзображения:')[0]
      if (active && isDiscussion(text)) continue
      const continuation = active && refineShopping(text, active)
      active = continuation ?? explicitShopping(text)
      if (!continuation) { urls = []; productIds = [] }
    } else if (active) {
      urls.push(...(turn.content.match(/https?:\/\/[^\s<>()[\]"']+/giu) ?? []))
      const ids = [...new Set(turn.content.match(/product-[a-f0-9-]{36}/giu) ?? [])].slice(0, 6)
      if (ids.length) productIds = ids
    }
  }
  return { active, urls, productIds }
}

export function clothingShopping(message: string, history: ShoppingHistory = []): ClothingShopping | undefined {
  if (closet.test(message) || otherTask.test(message) || isDiscussion(message)) return
  const { active, urls } = shoppingConversation(history)
  const continuation = active && refineShopping(message, active)
  const request = continuation ?? explicitShopping(message)
  if (!request) return
  return { ...request, excludeUrls: continuation && (more.test(message) || cheaper.test(message)) ? urls.slice(-24) : [] }
}

export function shoppingDiscussion(message: string, history: ShoppingHistory = []) {
  if (!isDiscussion(message)) return
  const { active, productIds } = shoppingConversation(history)
  if (active) return productIds
}

export const productColors = (value: string) => [...new Set(words(value).flatMap(word => colorsOfWord(word) ?? []))]
export const colorNames: Record<Color, string> = {
  black: 'чёрный', white: 'белый', grey: 'серый', beige: 'бежевый', brown: 'коричневый', blue: 'синий', green: 'зелёный',
  red: 'красный', pink: 'розовый', yellow: 'жёлтый', purple: 'фиолетовый', multicolor: 'разноцветный',
}
export const shoppingCompanions: Record<WardrobeCategory, WardrobeCategory[]> = {
  tops: ['bottoms', 'outerwear'], bottoms: ['tops'], outerwear: ['tops', 'bottoms'], dresses: ['outerwear', 'shoes'],
  shoes: ['bottoms', 'dresses'], bags: ['dresses', 'outerwear', 'tops'], accessories: ['tops', 'outerwear', 'dresses'],
}
export const fitsRequiredFacets = (value: string, requirements: ClothingShopping['requirements']) =>
  (Object.entries(requirements) as [Facet, string][]).every(([key, wanted]) => {
    const entries = facets[key]
    const desired = entries.find(([name]) => name === wanted)?.[1]
    return !!desired?.test(value)
  })

export function matchesShoppingColor(value: string, query: ClothingShopping) {
  if (query.shade) return !!shades.find(([label]) => label === query.shade)?.[1].test(value)
  return !query.color || productColors(value).includes(query.color)
}

export function publicShoppingTerms(query: ClothingShopping) {
  return [query.garment[1], ...Object.values(query.requirements), query.shade ?? (query.color && colorNames[query.color]), query.children && 'детский'].filter(Boolean).join(' ')
}

export function shoppingPrice(amount: number, currency: string) {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount)
}
