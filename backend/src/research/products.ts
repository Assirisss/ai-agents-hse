import { createHash, randomUUID } from 'node:crypto'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { load, type CheerioAPI } from 'cheerio'
import type { z } from 'zod'
import sharp from 'sharp'
import type { AgentGarment, WardrobeCategory, WardrobeProduct, WardrobeSource } from '../../../shared/wardrobe-agent.js'
import type { WardrobePhotoType } from '../../../shared/wardrobe-data.js'
import type { WebFinding } from '../../../shared/trends.js'
import { parsePage, PublicWebReader, type Resolver, type Transport, type WebResearch } from '../trends/web.js'
import { canonicalUrl } from '../trends/ranking.js'
import { colorsOfWord, words } from '../wardrobe/search.js'
import { fitsRequiredFacets, matchesShoppingColor, productColors, publicShoppingTerms, shoppingCompanions, shoppingPrice, type ClothingShopping } from '../wardrobe/shopping.js'
import type { toolSchemas } from '../wardrobe/agent-schema.js'

const maxBytes = 5 * 1024 * 1024
export type ProductImage = { bytes: Buffer; type: WardrobePhotoType }
type ImageTransport = (url: URL, address: Parameters<Transport>[1], signal: AbortSignal) => Promise<{
  status: number; headers: Record<string, string>; bytes: Buffer
}>

// PublicWebReader owns DNS, redirect and deadline checks. Its text transport cannot stream binary data.
const imageTransport: ImageTransport = (url, address, signal) => new Promise((resolve, reject) => {
  const req = (url.protocol === 'https:' ? https : http)({
    protocol: url.protocol, hostname: address.address, family: address.family, port: url.port || undefined,
    path: url.pathname + url.search, servername: url.hostname, agent: false, signal,
    headers: { Host: url.host, Accept: 'image/jpeg,image/png,image/webp', 'User-Agent': 'Mozilla/5.0 (compatible; Graphite wardrobe)' },
  }, response => {
    const status = response.statusCode ?? 500
    const headers = { location: response.headers.location || '', 'content-type': response.headers['content-type'] || '' }
    if (status !== 200) { response.destroy(); resolve({ status, headers, bytes: Buffer.alloc(0) }); return }
    if (!imageType(headers['content-type']) || Number(response.headers['content-length']) > maxBytes) {
      response.destroy(); reject(new Error('Недопустимый формат или размер фото')); return
    }
    const chunks: Buffer[] = []
    let size = 0
    response.on('error', reject)
    response.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) response.destroy(new Error('Фото больше 5 МБ'))
      else chunks.push(chunk)
    })
    response.on('end', () => resolve({ status, headers, bytes: Buffer.concat(chunks) }))
  })
  req.on('error', reject)
  req.end()
})

function imageType(header: string): WardrobePhotoType | undefined {
  const type = header.split(';')[0].trim().toLowerCase()
  if (type === 'image/jpeg' || type === 'image/png' || type === 'image/webp') return type
}
export async function downloadProductImage(url: string, signal: AbortSignal, resolver?: Resolver, send = imageTransport): Promise<ProductImage> {
  let image: ProductImage | undefined
  const reader = new PublicWebReader(resolver, async (target, address, deadline) => {
    const { bytes, status, headers } = await send(target, address, deadline)
    if (status === 200) {
      const type = imageType(headers['content-type'] || '')
      const expected = type === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
        : type === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
        : type === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
      if (!expected || !type || bytes.length > maxBytes) throw new Error('Неверный формат или размер изображения')
      image = { bytes, type }
    }
    return { status, headers, text: '', url: target.href }
  })
  await reader.get(url, signal)
  if (!image) throw new Error('Фото недоступно')
  const meta = await sharp(image.bytes).metadata()
  if (!meta.width || !meta.height || meta.width * meta.height > 40_000_000 || 'image/' + meta.format !== image.type) throw new Error('Фотография повреждена или слишком велика')
  return image
}

function link(value: unknown, base: string) {
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const url = new URL(value, base)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2000) return url.href
  } catch { /* Unsupported URL. */ }
}
type Fields = Record<string, unknown>
function objects(value: unknown): Fields[] {
  return (Array.isArray(value) ? value : [value]).filter((node): node is Fields => !!node && typeof node === 'object')
}
const text = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
const hasType = (node: Fields, type: string) => [node['@type']].flat().some(value => typeof value === 'string' && value.split('/').pop() === type)

export function extractProduct(html: string | CheerioAPI, pageUrl: string, allowMissingImage = false) {
  const $ = typeof html === 'string' ? load(html) : html
  const meta = (key: string) => text($(`meta[property="${key}"], meta[name="${key}"]`).first().attr('content'))
  const nodes: Fields[] = []
  for (const el of $('script[type="application/ld+json"]').toArray()) {
    try {
      for (const root of objects(JSON.parse($(el).text()))) nodes.push(root, ...objects(root['@graph']))
    } catch { /* Some shops also emit malformed tracking scripts. */ }
  }
  const type = meta('og:type').toLowerCase()
  if (type === 'article' || nodes.some(n => ['Article', 'NewsArticle', 'BlogPosting', 'CollectionPage', 'OfferCatalog', 'SearchResultsPage'].some(kind => hasType(n, kind)))) return null
  const products = nodes.filter(n => hasType(n, 'Product'))
  if (products.length > 1 || nodes.some(n => hasType(n, 'ItemList'))) return null
  const product = products[0]
  const micro = $('[itemtype$="/Product"]').first()
  const prop = (key: string) => {
    const element = micro.find(`[itemprop="${key}"]`).first()
    return text(element.attr('content') || element.attr('value') || element.text())
  }
  const amount = meta('product:price:amount') || meta('og:price:amount') || prop('price')
  if (!product && !['product', 'product.item', 'og:product'].includes(type) && !amount) return null
  const offer = objects(product?.offers)[0]
  if (offer && hasType(offer, 'AggregateOffer') && !(product?.sku || product?.mpn || product?.gtin || prop('sku'))) return null
  const image = [product?.image].flat().map(value => typeof value === 'string' ? value : objects(value)[0]?.url ?? objects(value)[0]?.contentUrl).find(Boolean)
  const imageUrl = link(image, pageUrl) ?? link(meta('og:image'), pageUrl)
  const name = (text(product?.name) || prop('name') || meta('og:title')).slice(0, 100)
  if (!name || (!imageUrl && !allowMissingImage)) return null
  const price = String(offer?.price ?? amount).trim().replace(/[\u0020\u00a0\u202f](?=\d{3}(?:[.,]|$))/g, '').replace(',', '.')
  const rawCurrency = (text(offer?.priceCurrency) || meta('product:price:currency') || meta('og:price:currency') || prop('priceCurrency')).toUpperCase()
  const currency = rawCurrency === 'RUR' ? 'RUB' : rawCurrency
  const url = [product?.url, offer?.url, meta('og:url')].map(value => link(value, pageUrl)).find(candidate => candidate && new URL(candidate).origin === new URL(pageUrl).origin) ?? pageUrl
  const description = [text(product?.material), text(product?.description), meta('og:description'), micro.find('[itemprop="description"]').first().text(),
    micro.text().match(/Материал верха.{0,50}/i)?.[0]].filter(Boolean).join(' ').slice(0, 1800)
  const availability = text(offer?.availability) || meta('product:availability') || prop('availability')
  const expires = Date.parse(text(offer?.priceValidUntil) || prop('priceValidUntil'))
  const validPrice = /^\d+(?:\.\d+)?$/.test(price) && /^[A-Z]{3}$/.test(currency) && Number(price) > 0 && Number(price) <= 999999999 &&
    !(Number.isFinite(expires) && expires + 86400_000 < Date.now())
  const color = text(product?.color) || prop('color') || meta('product:color') || description.match(/(?:цвет|colou?r)\s*:\s*([\p{L} ]{2,60})(?=[),;.!]|$)/iu)?.[1].trim() || ''
  return { name, imageUrl, url, description, color, offer: validPrice ? { amount: Number(price), currency } : undefined,
    ...(availability && { availability }) }
}

// Public search terms come exclusively from this bilingual vocabulary. Personal names, brands,
// free-form hints and notes cannot enter a provider query. Match the same style at all three stages.
const styles: { category: WardrobeCategory; ru: string; en: string; match: RegExp }[] = [
  { category: 'shoes', ru: 'лоферы', en: 'loafers', match: /лофер|loafers?/i },
  { category: 'bags', ru: 'сумка через плечо', en: 'crossbody bag', match: /кроссбоди|через плечо|cross[ -]?body/i },
  { category: 'accessories', ru: 'шарф', en: 'scarf', match: /шарф|scar(?:f|ves)/i },
  { category: 'outerwear', ru: 'бомбер', en: 'bomber jacket', match: /бомбер|bomber/i },
  { category: 'tops', ru: 'кардиган', en: 'cardigan', match: /кардиган|cardigan/i },
  { category: 'bottoms', ru: 'широкие джинсы', en: 'wide leg jeans', match: /широк\S* джинс|wide[ -]leg.*jean/i },
  { category: 'dresses', ru: 'платье-комбинация', en: 'slip dress', match: /плать\S*[ -]комбинац|slip dress/i },
  { category: 'shoes', ru: 'кроссовки', en: 'sneakers', match: /кроссовк|sneaker|trainers/i },
  { category: 'shoes', ru: 'балетки', en: 'ballet flats', match: /балетк|ballet flat/i },
  { category: 'bags', ru: 'сумка-тоут', en: 'tote bag', match: /тоут|tote/i },
  { category: 'accessories', ru: 'ремень', en: 'belt', match: /ремен|ремн|\bbelt/i },
  { category: 'outerwear', ru: 'тренч', en: 'trench coat', match: /тренч|trench/i },
  { category: 'outerwear', ru: 'замшевая куртка', en: 'suede jacket', match: /замш\S* куртк|suede.*jacket/i },
  { category: 'tops', ru: 'поло', en: 'polo shirt', match: /поло|\bpolo/i },
  { category: 'bottoms', ru: 'брюки карго', en: 'cargo pants', match: /карго|cargo/i },
  { category: 'accessories', ru: 'балаклава', en: 'balaclava', match: /балаклав|balaclava/i },
]
const publicHints = [
  { match: /мужск|menswear|\bmen'?s?\b/i, ru: 'мужские', en: 'men' },
  { match: /женск|womenswear|\bwomen/i, ru: 'женские', en: 'women' },
  { match: /минимал|minimal/i, ru: 'минимализм', en: 'minimalist' },
  { match: /спортив|sport/i, ru: 'спортивный стиль', en: 'sporty' },
  { match: /уличн|streetwear/i, ru: 'стритвир', en: 'streetwear' },
]
/** Keep general fashion language and standardized style names. Unknown tokens never leave the app. */
export function publicTrendTopic(input: string) {
  const vocabulary = /^(мод(а|ы|е|у|н(ая|ые|ый|ых))|тренд(ы|ов|а)?|одежд(а|ы|е|у)|обувь|сумки|платья|брюки|рубашки|куртки|свитеры|джинсы|аксессуары|цвета|тенденции|стиль|стиля|и|для|осенняя|осенние|зимняя|зимние|летняя|летние|весенняя|весенние|повседневная|повседневные|мужская|мужские|женская|женские|fashion|trends?|style|clothing|(?:20)\d{2})$/i
  const general = words(input).filter(w => vocabulary.test(w))
  const types = styles.filter(s => s.match.test(input)).map(s => s.ru)
  return [...new Set([...general, ...types])].join(' ').slice(0, 160) || 'тенденции моды'
}
const qualifiers = [
  /shiny|глянцев|блестящ|лакирован|patent leather/i, /suede|замш/i, /woven|плет[её]н/i,
  /tassel|кисточк/i, /belgian|бельгийск/i, /slipper|слипер/i, /velvet|бархат/i, /heeled|на каблуке/i, /chunky|массивн/i, /penny|пенни/i, /leopard|леопард/i, /quilted|ст[её]ган/i, /cropped|укороченн/i,
]

/** Read only same-shop detail pages when the search engine returned a category listing. */
function shopLinks(html: string | CheerioAPI, pageUrl: string, limit = 3) {
  const $ = typeof html === 'string' ? load(html) : html
  const anchors = $('a[data-product][href], a[itemprop="url"][href], a[href*="/product/"], a[href*="/products/"], a[href*="/product-"], a[href*="/p/"], a[href*="/catalog/"][href*=".html"], a[class*="product"][href]')
  const local = new Set<string>()
  for (const anchor of anchors.toArray()) {
    const target = link($(anchor).attr('href'), pageUrl)
    if (target && new URL(target).origin === new URL(pageUrl).origin && target !== pageUrl) local.add(target)
    if (local.size >= limit) break
  }
  return local
}

export type ProductQuery = z.infer<typeof toolSchemas.wardrobe_find_trend_items>
type ProductContext = { garments: AgentGarment[]; sources: WardrobeSource[]; message: string }
export interface ProductFinder {
  find(query: ProductQuery, context: ProductContext, signal: AbortSignal, onCost?: (usd: number) => void): Promise<WardrobeProduct[]>
  shop?(query: ClothingShopping, garments: AgentGarment[], signal: AbortSignal, onCost?: (usd: number) => void): Promise<{ items: WardrobeProduct[]; checkedPages: number }>
  get(imageId: string): WardrobeProduct | undefined
}

const retailerHome = (host: string) => host.replace(/^www\./u, '')
const childProduct = /детск|девочек|мальчиков|\bkids|junior|children/iu
const unavailableOffer = /out[ _-]?of[ _-]?stock|sold[ _-]?out|discontinued|pre[ _-]?order|нет в наличии|распродан|недоступ/iu
const neutral = new Set(['black', 'white', 'grey', 'beige', 'brown'])
function styleMatch(category: WardrobeCategory, colors: ReturnType<typeof productColors>, garments: AgentGarment[]) {
  const wardrobeColors = new Set(garments.map(g => g.color))
  const related = garments.filter(g => shoppingCompanions[category].includes(g.category))
  const sameColor = related.find(g => colors.includes(g.color))
  const neutralPair = related.find(g => neutral.has(g.color) || colors.some(color => neutral.has(color)))
  const match = sameColor ?? neutralPair
  const palette = colors.some(color => wardrobeColors.has(color))
  const reason = sameColor ? `Повторяет цвет вещи «${sameColor.name.slice(0, 100)}» из вашего гардероба.`
    : neutralPair && colors.length ? `Нейтральные оттенки подойдут для сочетания с вашей вещью «${neutralPair.name.slice(0, 100)}».`
      : palette ? 'Оттенок встречается в вашем гардеробе.' : 'Характеристики подтверждены на странице магазина.'
  return { score: (palette ? 3 : 0) + (match && colors.length ? 2 : 0), reason }
}

const befreeCatalogs: Record<string, readonly [string?, string?]> = {
  рубашка: ['muzhskaya/rubaski-muzskie', 'zhenskaya/bluzki-i-rubaski'], блузка: [undefined, 'zhenskaya/bluzki-i-rubaski'],
  джинсы: ['muzhskaya/dzinsy-muzskie', 'zhenskaya/dzinsy'], куртка: ['muzhskaya/kurtki-muzskie', 'zhenskaya/kurtki'],
  футболка: ['muzhskaya/muz-futbolki-i-longslivy', 'zhenskaya/futbolki-i-topy'], платье: [undefined, 'zhenskaya/platya'],
}

function catalogUrls(query: ClothingShopping) {
  const inRoubles = !query.budget || query.budget.currency === 'RUB'
  if (!inRoubles || query.children) return []
  const [, type] = query.garment
  const gender = query.requirements.gender
  const [men, women] = befreeCatalogs[type] ?? []
  const befree = [gender !== 'женский' ? men : undefined, gender !== 'мужской' ? women : undefined].flatMap(path => path ? [`https://befree.ru/${path}`] : [])
  const sela = type === 'рубашка' ? [
    ...(gender !== 'женский' ? ['https://www.sela.ru/eshop/men/rubashki/'] : []),
    ...(gender !== 'мужской' ? ['https://www.sela.ru/eshop/women/rubashki_i_bluzy/'] : []),
  ] : []
  const terms = publicShoppingTerms(query)
  const lamoda = new URL('https://www.lamoda.ru/catalogsearch/result/')
  lamoda.searchParams.set('q', terms)
  const candidates = [...befree, ...sela, lamoda.href]
  return candidates.filter(url => !query.retailer || retailerHome(new URL(url).hostname) === query.retailer)
}

export class ProductResearch implements ProductFinder {
  constructor(private web: Pick<WebResearch, 'search'>,
    private attachments: { save(card: WardrobeProduct, image?: ProductImage): void; get(id: string): WardrobeProduct | undefined },
    private reader = new PublicWebReader(), private download = downloadProductImage) {}
  get(id: string) { return this.attachments.get(id) }
  async shop(query: ClothingShopping, garments: AgentGarment[], signal: AbortSignal, onCost?: (usd: number) => void) {
    const [category, , matchesType] = query.garment
    const terms = publicShoppingTerms(query)
    const marketplace = query.retailer ? ` site:${query.retailer}` : ''
    const searchHint = query.budget?.currency === 'USD' ? ' USD' : query.budget?.currency === 'EUR' ? ' EUR' : ''
    const requested = `${terms} купить цена${searchHint}${marketplace}`
    const excluded = new Set(query.excludeUrls.map(canonicalUrl))
    const visited = new Set<string>()
    const discoveryDeadline = Date.now() + 28_000
    let checkedPages = 0
    const matchesRetailer = (url: URL) => !query.retailer || retailerHome(url.hostname) === query.retailer
    const page = async (url: string, catalog: boolean, browseLinks: boolean) => {
      const address = canonicalUrl(url)
      if (!address || visited.has(address) || excluded.has(address) || !matchesRetailer(new URL(address))) return null
      visited.add(address)
      try {
        const duration = Math.min(5000, Math.max(1, discoveryDeadline - Date.now()))
        const result = await this.reader.get(address, AbortSignal.any([signal, AbortSignal.timeout(duration)]))
        if (!matchesRetailer(new URL(result.url))) return null
        checkedPages++
        const $ = load(result.text)
        const product = catalog ? null : extractProduct($, result.url, true)
        const links = !product && browseLinks ? [...shopLinks($, result.url, catalog ? 7 : 3)] : []
        return { url: result.url, product, links }
      } catch { signal.throwIfAborted(); return null }
    }
    const scan = async (urls: string[], catalog = false, browseLinks = true) => {
      const results: NonNullable<Awaited<ReturnType<typeof page>>>[] = []
      // Limit live DOMs. Keep only extracted fields and short link lists between batches.
      for (let i = 0; i < urls.length && Date.now() < discoveryDeadline; i += 2) {
        const batch = await Promise.all(urls.slice(i, i + 2).map(url => page(url, catalog, browseLinks)))
        for (const result of batch) if (result) results.push(result)
      }
      return results
    }
    const search = async () => {
      try { return (await this.web.search(requested, AbortSignal.any([signal, AbortSignal.timeout(15_000)]), undefined, { onWebUsage: onCost }))
        .filter(hit => query.children || !childProduct.test(hit.title ?? '')).slice(0, 8).map(hit => hit.url) }
      catch { signal.throwIfAborted(); return [] }
    }
    const catalogs = catalogUrls(query)
    const [hits, catalogPages] = await Promise.all([search(), scan(catalogs, true)])
    const catalogDetails = catalogPages.flatMap(result => result.links)
    const pages = await scan([...hits, ...catalogDetails.slice(0, 20)])
    const linked = pages.flatMap(result => result.links)
    const extraPages = await scan([...new Set(linked)].filter(url => !visited.has(url)).slice(0, 8), false, false)
    const checkedAt = new Date().toISOString()
    const found = [...pages, ...extraPages].flatMap(result => {
      const { product } = result
      const url = canonicalUrl(result.url)
      if (!product || !url || excluded.has(url) || !matchesType.test(product.name) || unavailableOffer.test(product.availability ?? '')) return []
      const description = `${product.name} ${product.description} ${new URL(url).pathname}`
      if ((!query.children && childProduct.test(description)) || !fitsRequiredFacets(description, query.requirements)) return []
      const colors = productColors(product.name + ' ' + product.color)
      if (!matchesShoppingColor(product.name + ' ' + product.color, query)) return []
      const minorPrice = product.offer ? Math.round(product.offer.amount * 100) : null
      if (query.budget && (product.offer?.currency !== query.budget.currency || minorPrice === null || minorPrice > query.budget.maxMinor)) return []
      return [{ product, url, minorPrice, ...styleMatch(category, colors, garments) }]
    })
    const seen = new Set<string>()
    const byPrice = (a: typeof found[number], b: typeof found[number]) => (a.minorPrice ?? Infinity) - (b.minorPrice ?? Infinity)
    const choices = found.sort((a, b) => Number(!a.product.offer) - Number(!b.product.offer) || (query.preferLowerPrice ? byPrice(a, b) || b.score - a.score : b.score - a.score || byPrice(a, b)))
      .filter(item => !seen.has(item.url) && seen.add(item.url)).slice(0, 3)
    const items: WardrobeProduct[] = []
    for (const { product, url, minorPrice, reason } of choices) {
      const shop = retailerHome(new URL(url).hostname)
      const offer = product.offer
      const currency = offer?.currency
      const supported = currency === 'RUB' || currency === 'EUR' || currency === 'USD'
      const source: WardrobeSource = { id: 'offer-' + createHash('sha256').update(url).digest('hex').slice(0, 16), title: product.name, url,
        publishedAt: null, checkedAt, sourceName: shop, read: true, excerpt: offer ? shoppingPrice(offer.amount, offer.currency) : 'Цена на странице не подтверждена.' }
      const styling = product.color ? [reason, `Цвет в карточке магазина — ${product.color.slice(0, 60)}.`].join(' ') : reason
      const draft: WardrobeProduct['draft'] = { name: product.name, category, priceMinor: supported ? minorPrice : null,
        currency: supported ? currency : 'RUB', ...(!supported && offer ? { originalOffer: offer } : {}), priority: 'normal', url, notes: styling }
      const id = 'product-' + randomUUID()
      const card: WardrobeProduct = { id, kind: 'product', draft, shop, offer, reason: styling, source }
      let image: ProductImage | undefined
      if (product.imageUrl && Date.now() < discoveryDeadline + 8000) {
        const photo = await this.download(product.imageUrl, AbortSignal.any([signal, AbortSignal.timeout(3500)])).catch(() => undefined)
        if (photo) {
          const bytes = await sharp(photo.bytes, { limitInputPixels: 10_000_000 }).resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 }).toBuffer().catch(() => undefined)
          if (bytes) image = { bytes, type: 'image/webp' }
        }
      }
      signal.throwIfAborted()
      try {
        const stored = image ? { ...card, imageId: id } : card
        this.attachments.save(stored, image)
        items.push(stored)
      } catch { items.push(card) }
    }
    return { items, checkedPages }
  }

  async find(query: ProductQuery, context: ProductContext, signal: AbortSignal, onCost?: (usd: number) => void) {
    const { garments, sources } = context
    const choices = styles.filter(s => !query.excludeCategories.includes(s.category) && (!query.category || s.category === query.category))
    const style = choices.find(s => s.match.test(query.topic)) ?? choices.find(s => sources.some(source => s.match.test(source.title)) && !garments.some(g => s.match.test(g.name))) ??
      choices.find(s => !garments.some(g => g.category === s.category)) ?? choices.find(s => !garments.some(g => s.match.test(g.name))) ?? choices[0]
    if (!style) return []
    const explicitHints = publicHints.filter(h => h.match.test(context.message))
    const hints = query.styleHint ? explicitHints.filter(h => h.match.test(query.styleHint!) || explicitHints.length === 1) : explicitHints
    const en = [style.en, ...hints.map(h => h.en)].join(' ')
    const ru = [style.ru, ...hints.map(h => h.ru)].join(' ')
    const search = (q: string) => this.web.search(q, signal, undefined, { onWebUsage: onCost })
    const fresh = (date: string | null) => !!date && Date.parse(date) <= Date.now() && Date.parse(date) >= Date.now() - 365 * 86400_000
    const supports = (s: WardrobeSource) => fresh(s.publishedAt) && style.match.test(s.title + ' ' + (s.excerpt ?? '')) && /trend|fashion|runway|season|style|тренд|мод[аеуыны]|сезон/i.test(s.title + ' ' + (s.excerpt ?? ''))
    const editorialLinks = new Map<string, WardrobeSource>()
    const evidenceSections = new Map<string, string[]>()
    let evidence = sources.filter(supports)
    if (!evidence.length) {
      const hits = await search(`${en} fashion trend this season ${new Date().getUTCFullYear()} fashion magazine article`)
      const readSource = async (hit: WebFinding) => {
        try {
          const page = await this.reader.get(hit.url, AbortSignal.any([signal, AbortSignal.timeout(7500)]))
          const article = parsePage(page.text, { ...hit, url: page.url })
          const excerpt = article.text?.match(new RegExp('[^.!?]{0,100}(?:' + style.match.source + ')[^.!?]{0,140}', 'i'))?.[0] ?? article.snippet
          const source = { id: hit.id, url: page.url, title: article.title, excerpt, sourceName: new URL(page.url).hostname, publishedAt: article.publishedAt, read: true }
          if (!supports(source)) return
          const $ = load(page.text)
          evidenceSections.set(source.id, $('article h2, article h3, main h2, main h3').map((_i, e) => text($(e).text())).get()
            .filter(title => title.length <= 100 && style.match.test(title) && !/shop|buy|купить/i.test(title)).slice(0, 12))
          const articleLinks = new Set<string>()
          for (const anchor of $('article a[href], main a[href]').toArray()) {
            const href = link($(anchor).attr('href'), page.url)
            if (!href) continue
            const outbound = new URL(href)
            const target = link(outbound.searchParams.get('u') || outbound.searchParams.get('url') || href, page.url)
            if (!target || new URL(target).hostname === new URL(page.url).hostname) continue
            if (style.match.test(new URL(target).pathname) || /\/(product[s]?|p|dp)\//.test(new URL(target).pathname)) articleLinks.add(target)
            if (articleLinks.size >= 5) break
          }
          for (const url of articleLinks) editorialLinks.set(url, source)
          return source
        } catch { signal.throwIfAborted() }
      }
      const candidates = await Promise.all(hits.slice(0, 6).map(readSource))
      evidence = candidates.flatMap(source => source ? [source] : [])
    }
    if (!evidence.length) return []
    const cards: WardrobeProduct[] = []
    const seen = new Set<string>()
    const visited = new Set<string>()
    // Try the local market first. Bound concurrent reads and stop downloading as soon as enough cards exist.
    for (const q of [`${ru} купить карточка товара цена`, `buy ${en} individual product page shop price`]) {
      let hits: WebFinding[]
      try { hits = await search(q) } catch { signal.throwIfAborted(); continue }
      const searchUrls = hits.filter(h => !/девочек|мальчиков|детск|для детей|kids|junior|children/i.test(h.title ?? '') || /детск|реб[её]н|kids|children/i.test(context.message)).map(h => h.url).filter(url => !visited.has(url)).slice(0, 8)
      const urls = [...new Set([...searchUrls, ...[...editorialLinks.keys()].filter(url => !visited.has(url)).slice(0, 4)])]
      const detailLinks = new Set<string>()
      const discoveryCount = urls.length
      for (let i = 0; i < urls.length;) {
        const batch = urls.slice(i, i + 4)
        const results = await Promise.all(batch.map(async url => {
          visited.add(url)
          try {
            const page = await this.reader.get(url, AbortSignal.any([signal, AbortSignal.timeout(7500)]))
            const product = extractProduct(page.text, page.url)
            if (!product && i < discoveryCount) {
              for (const detail of shopLinks(page.text, page.url)) if (!visited.has(detail)) detailLinks.add(detail)
            }
            return product ? { ...product, linkedBy: editorialLinks.get(url) } : null
          } catch { signal.throwIfAborted(); return null }
        }))
        if (i < discoveryCount && i + 4 >= discoveryCount) urls.push(...[...detailLinks].filter(url => !urls.includes(url)).slice(0, 8))
        i += batch.length
        for (const p of results) {
          if (!p || !p.imageUrl || seen.has(p.url) || !style.match.test(p.name)) continue
          const matchesProduct = (heading: string) => qualifiers.every(pattern => !pattern.test(heading) || pattern.test(p.name + ' ' + p.description))
          const reference = evidence.flatMap(source => {
            const headings = evidenceSections.get(source.id)
            return (headings?.length ? headings : [style.match.test(source.title) ? source.title : source.excerpt || source.title])
              .filter(matchesProduct).map(heading => ({ source, heading }))
          })[0]
          const source = p.linkedBy ?? reference?.source
          if (!source) continue
          const reason = p.linkedBy ? `Товар из подборки ${source.sourceName} «${source.title.slice(0, 200)}».`
            : `${source.sourceName} выделяет «${reference.heading.slice(0, 180)}» в подборке тенденций сезона.`
          if (/детск|девочек|мальчиков|kids|junior|children/i.test(p.name + ' ' + p.url) && !/детск|реб[её]н|kids|children/i.test(context.message)) continue
          if (hints.some(h => h.en === 'men') && /женск|women['’]?s/i.test(p.name)) continue
          if (hints.some(h => h.en === 'women') && /мужск|\bmen['’]?s/i.test(p.name)) continue
          seen.add(p.url)
          const colors = words(p.name + ' ' + p.color).flatMap(w => colorsOfWord(w) ?? [])
          if (garments.some(g => g.category === style.category && style.match.test(g.name) && (!colors.length || colors.includes(g.color)))) continue
          let image: ProductImage
          try { image = await this.download(p.imageUrl, signal) } catch { signal.throwIfAborted(); continue }
          const currency = p.offer?.currency
          const supported = currency === 'RUB' || currency === 'EUR' || currency === 'USD'
          const imageId = 'product-' + randomUUID()
          const draft: WardrobeProduct['draft'] = { name: p.name, category: style.category, priceMinor: supported && p.offer ? Math.round(p.offer.amount * 100) : null,
            currency: supported ? currency : 'RUB', ...(!supported && p.offer ? { originalOffer: p.offer } : {}), priority: 'normal', url: p.url,
            notes: [reason, source.url].join('\n').slice(0, 1000) }
          const card: WardrobeProduct = { id: imageId, kind: 'product', imageId, draft, shop: new URL(p.url).hostname, offer: p.offer, reason, source }
          this.attachments.save(card, image)
          cards.push(card)
          if (cards.length === query.limit) return cards
        }
      }
    }
    return cards
  }
}
