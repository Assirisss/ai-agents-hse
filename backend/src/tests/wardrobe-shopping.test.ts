import test from 'node:test'
import assert from 'node:assert/strict'
import type { OrchestratorReply } from '../../../shared/orchestrator.js'
import type { WardrobeAgentReply, WardrobeChatRequest } from '../../../shared/wardrobe-agent.js'
import type { WebFinding } from '../../../shared/trends.js'
import { createApp } from '../app.js'
import { routeMessage } from '../orchestrator/router.js'
import { ProductResearch } from '../research/products.js'
import { PublicWebReader } from '../trends/web.js'
import { clothingShopping } from '../wardrobe/shopping.js'
import { WardrobeStore } from '../wardrobe/store.js'

const question = 'Найди рубашку д 4000 подходящую мне по стилю'
const today = '2026-01-12'
const worn = { id: 'closet-local-id', name: 'Джинсы NIKprivate', category: 'bottoms' as const, color: 'blue' as const,
  season: 'all' as const, brand: 'private producer', notes: 'private event detail', updatedAt: '2026-01-11T10:00:00.000Z' }
const request: WardrobeChatRequest = { message: question, history: [], today, allowTrends: false, trendTopic: 'мода',
  snapshot: { garments: [worn], outfits: [], wears: [], wishlist: [], totals: { garments: 1, outfits: 0, wears: 0, wishlist: 0 } },
  attachments: [{ id: 'photo-local-id', name: 'private-image.jpg', processing: 'original' }], dayContext: { events: [{ time: '10:00', title: 'private calendar detail' }] } }
const now = () => new Date(`${today}T12:00:00Z`)
const historyFor = (reply: WardrobeAgentReply): WardrobeChatRequest['history'] => [
  { role: 'user', content: question },
  { role: 'assistant', content: ['Предложения магазинов:', ...reply.actions.map(item => item.id), ...reply.sources.map(item => `<${item.url}>`)].join(' ') },
]

test('shopping intent handles budget and color refinements but leaves unrelated questions to their sections', () => {
  const history: WardrobeChatRequest['history'] = [{ role: 'user', content: question }]
  assert.deepEqual(clothingShopping(question)?.budget, { maxMinor: 400000, currency: 'RUB' })
  assert.deepEqual(clothingShopping('Рубашку не дороже 4,5 тыс. рублей')?.budget, { maxMinor: 450000, currency: 'RUB' })
  assert.deepEqual(clothingShopping('Где купить джинсы до 90 EUR?')?.budget, { maxMinor: 9000, currency: 'EUR' })
  assert.equal(clothingShopping('Подбери ещё', history)?.garment[1], 'рубашка')
  assert.equal(clothingShopping('Покажи варианты до 2500 рублей', history)?.budget?.maxMinor, 250000)
  assert.equal(clothingShopping('А лучше голубую?', history)?.shade, 'голубой')
  assert.equal(clothingShopping('Найди рубашку под мои чёрные джинсы до 3000')?.color, undefined)
  assert.equal(clothingShopping('Найди мою белую рубашку в гардеробе', history), undefined)
  assert.equal(clothingShopping('По фото найди похожую рубашку до 4000', history), undefined)
  assert.deepEqual(routeMessage('А до 2500 рублей?', history).domains, ['wardrobe'])
  assert.deepEqual(routeMessage('А сколько потратил вчера?', history).domains, ['finance'])
  assert.deepEqual(routeMessage('Поищи новости про куртки', history).domains, ['wardrobe', 'research'])
  assert.equal(clothingShopping('А до 2500 рублей?', [...history, { role: 'user', content: 'Покажи дела на неделю' }]), undefined)
})

test('both chat routes return verified offer links, preserve budget through follow-up, and never send private facts to discovery', async t => {
  const store = new WardrobeStore()
  const photo = Buffer.from('private photo data')
  store.saveGarment({ ...worn, createdAt: worn.updatedAt }, { display: photo, original: photo, processing: 'original', displayType: 'image/jpeg', originalType: 'image/jpeg' })
  const queries: string[] = []
  let currentReads = 0
  let peakReads = 0
  const shop = 'https://shop.example'
  const product = (name: string, price?: number, currency = 'RUB', extra: Record<string, string> = {}, description = '') =>
    `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name, description,
      offers: price === undefined ? undefined : { '@type': 'Offer', price, priceCurrency: currency, ...extra } })}</script>`
  const pages = new Map([
    ['/catalog', '<a href="/product/blue">Рубашка</a><a href="/product/navy">Рубашка</a><a href="/product/expensive">Рубашка</a>'],
    ['/product/blue', product('Хлопковая рубашка', 2399, 'RUB', {}, 'Рубашка из хлопка (цвет: голубой)')], ['/product/navy', product('Тёмно-синяя рубашка', 3199)],
    ['/product/expensive', product('Белая рубашка', 4999)], ['/product/no-price', product('Рубашка неизвестной цены')],
    ['/product/no-stock', product('Серая рубашка', 2000, 'RUB', { availability: 'https://schema.org/OutOfStock' })],
    ['/product/stale', product('Зелёная рубашка', 2000, 'RUB', { priceValidUntil: '2001-01-01' })],
    ['/product/wrong-currency', product('Белая рубашка', 30, 'USD')],
    ['/product/wrong-type', product('Футболка с пуговицами', 1999)],
  ])
  const reader = new PublicWebReader(async () => [{ address: '8.8.8.8', family: 4 }], async target => {
    currentReads++
    peakReads = Math.max(peakReads, currentReads)
    await new Promise<void>(resolve => setImmediate(resolve))
    const body = target.origin === shop && pages.get(target.pathname)
    currentReads--
    return { status: body ? 200 : 404, headers: {}, text: body || '', url: target.href }
  })
  const products = new ProductResearch({ search: async query => {
    queries.push(query)
    return ['/catalog', '/product/no-price', '/product/no-stock', '/product/stale', '/product/wrong-currency', '/product/wrong-type']
      .map(path => ({ url: shop + path, title: 'Рубашки', snippet: 'Рубашка от 199 ₽' }) as WebFinding)
  } }, { save: (card, image) => store.saveProduct(card, image), get: id => store.product(id) }, reader)
  let modelCalls = 0
  const app = createApp(undefined, { wardrobeStore: store, wardrobeProducts: products, now,
    wardrobePlanner: { provider: 'fixture', next: async messages => {
      modelCalls++
      assert.match(messages.at(-1)?.content ?? '', /Хлопковая рубашка/)
      assert.match(messages.at(-1)?.content ?? '', /Джинсы NIKprivate/)
      assert.doesNotMatch(messages.at(-1)?.content ?? '', /private calendar|private-image|closet-local-id|bottoms/)
      return { content: '{"choices":[{"product":1,"with":[1,8],"reason":"casual"}]}', calls: [] }
    } } })
  t.after(() => app.close())
  const specialistResponse = await app.inject({ method: 'POST', url: '/api/wardrobe/agent/chat/stream', payload: request })
  assert.equal(specialistResponse.statusCode, 200)
  const events = specialistResponse.body.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(events.filter(event => event.type === 'result').length, 1)
  assert.ok(events.some(event => event.progress?.tool === 'wardrobe_shop'))
  const specialist: WardrobeAgentReply = events.at(-1).reply
  assert.equal(specialist.status, 'completed')
  assert.equal(specialist.metrics?.modelCalls, 0)
  assert.deepEqual(specialist.sources.map(source => source.url), [shop + '/product/blue', shop + '/product/navy'])
  assert.ok(specialist.sources.every(source => source.checkedAt && source.read))
  assert.match(specialist.actions[0].reason, /Джинсы NIKprivate/)
  assert.match(specialist.actions[0].reason, /голубой/)
  assert.equal(specialist.actions[0].kind === 'product' && specialist.actions[0].imageId, undefined)
  assert.equal(store.wishlist().length, 0)

  async function ask(message: string, history: WardrobeChatRequest['history'] = []) {
    const response = await app.inject({ method: 'POST', url: '/api/orchestrator/ask', payload: { message, history } })
    assert.equal(response.statusCode, 200)
    return response.json<OrchestratorReply>()
  }
  const unified = await ask(question)
  assert.deepEqual(unified.steps.map(step => step.tool), ['ask_wardrobe'])
  assert.deepEqual(unified.stylistReply?.sources.map(source => source.url), specialist.sources.map(source => source.url))
  const productHistory = historyFor(unified.stylistReply!)
  const narrowed = await ask('А до 2500 рублей?', productHistory)
  assert.deepEqual(narrowed.stylistReply?.sources.map(source => source.url), [shop + '/product/blue'])
  const shade = await ask('А лучше голубую?', productHistory)
  assert.deepEqual(shade.stylistReply?.sources.map(source => source.url), [shop + '/product/blue'])
  const another = await ask('Подбери ещё', productHistory)
  assert.equal(another.stylistReply?.status, 'limited')
  assert.match(another.answer, /Не удалось подтвердить варианты/)
  assert.deepEqual(another.stylistReply?.actions, [])
  const styling = await ask('С чем носить первую?', productHistory)
  assert.match(styling.answer, /сочетать с «Джинсы NIKprivate»/)
  assert.deepEqual(styling.stylistReply?.sources.map(source => source.url), specialist.sources.map(source => source.url))
  const comparedPrices = await ask('Какая из них дешевле?', productHistory)
  assert.match(comparedPrices.answer, /2\s399\s₽/u)
  assert.equal(modelCalls, 1)
  assert.deepEqual(queries, ['рубашка купить цена', 'рубашка купить цена', 'рубашка купить цена', 'рубашка голубой купить цена', 'рубашка купить цена'])
  assert.ok(queries.every(query => !/private|closet|photo|4000/.test(query)))
  assert.ok(peakReads <= 2, 'Shop reads keep at most two product documents live at once')
})
