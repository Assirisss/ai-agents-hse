import test from 'node:test'
import sharp from 'sharp'
import assert from 'node:assert/strict'
import type { WebFinding } from '../../../shared/trends.js'
import { PublicWebReader } from '../trends/web.js'
import { downloadProductImage, extractProduct, ProductResearch, publicTrendTopic } from '../research/products.js'
import { toolSchemas } from '../wardrobe/agent-schema.js'
import { actionSchema, WardrobeStore } from '../wardrobe/store.js'

const url = 'https://shop.example/items/penny'
const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`
const meta = (property: string, content: string) => `<meta property="${property}" content="${content}">`
const product = { '@type': 'Product', name: 'Penny loafers', image: { url: '/shoe.jpg' }, offers: { '@type': 'Offer', price: '124.95', priceCurrency: 'USD', url: '/items/penny?size=41' } }
const signal = new AbortController().signal
const resolver = async () => [{ address: '8.8.8.8', family: 4 }]
const jpeg = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#777' } }).jpeg().toBuffer()

test('individual Product in a graph uses same-shop offer URL, relative image and decimal price', () => {
  assert.deepEqual(extractProduct(ld({ '@graph': [product] }), url), {
    name: product.name, imageUrl: 'https://shop.example/shoe.jpg', url: url + '?size=41', description: '', color: '', offer: { amount: 124.95, currency: 'USD' },
  })
})
test('Open Graph product supports an unknown price and avoids editorial and listing cards', () => {
  const base = meta('og:title', 'Red loafers') + meta('og:image', '/shoe.webp')
  assert.equal(extractProduct(base + meta('og:type', 'product'), url)?.offer, undefined)
  assert.deepEqual(extractProduct(base + meta('product:price:amount', '12.30') + meta('product:price:currency', 'EUR'), url)?.offer, { amount: 12.3, currency: 'EUR' })
  for (const markers of ['', meta('og:type', 'article') + ld(product), ld({ '@type': 'ItemList', itemListElement: [product] }),
    ld({ ...product, offers: { '@type': 'AggregateOffer', offerCount: 40 } }), ld([product, { '@type': 'OfferCatalog' }])]) {
    assert.equal(extractProduct(base + markers, url), null)
  }
})
test('pinned image downloads reject private redirect, incompatible MIME, magic bytes and oversized buffers', async () => {
  const download = (type: string, bytes: Buffer) => downloadProductImage(url, signal, resolver, async (_url, address) => {
    assert.equal(address.address, '8.8.8.8')
    return { status: 200, bytes, headers: { 'content-type': type } }
  })
  assert.deepEqual((await download('image/jpeg; charset=binary', jpeg)).bytes, jpeg)
  await assert.rejects(download('image/svg+xml', jpeg))
  await assert.rejects(download('image/png', jpeg))
  await assert.rejects(download('image/jpeg', Buffer.concat([jpeg, Buffer.alloc(5 * 1024 * 1024)])))
  let sends = 0
  await assert.rejects(downloadProductImage(url, signal, resolver, async () => {
    sends++
    return { status: 302, headers: { location: 'http://127.0.0.1/private' }, bytes: Buffer.alloc(0) }
  }), /непубличный/)
  assert.equal(sends, 1)
})
test('finder keeps personal inputs local, skips a matching owned color/style and stores only sourced products', async () => {
  const store = new WardrobeStore()
  const queries: string[] = []
  const urls = [url + '/black', url + '/green']
  const web = { search: async (q: string) => { queries.push(q); return urls.map(url => ({ url }) as WebFinding) } }
  const reader = new PublicWebReader(resolver, async target => ({ status: 200, headers: {}, url: target.href, text: ld({ ...product, name: target.pathname.split('/').pop() + ' loafers', url: target.href }) }))
  const research = new ProductResearch(web, { save: (card, image) => store.saveProduct(card, image), get: id => store.product(id) }, reader, async () => ({ bytes: jpeg, type: 'image/jpeg' }))
  const source = { title: 'Loafers are back in style this season', id: 'article', sourceName: 'Fashion', url: 'https://mag.example/trend', publishedAt: new Date().toISOString() }
  try {
    const cards = await research.find({ topic: 'лоферы secret-personal-item', styleHint: 'private-brand', excludeCategories: [], limit: 1 }, {
      message: 'Найди мужские лоферы', sources: [source], garments: [{ id: 'g1', category: 'shoes', color: 'black', name: 'Чёрные лоферы', brand: 'private-brand', notes: 'private-notes', season: 'all', updatedAt: source.publishedAt }],
    }, signal)
    assert.equal(cards.length, 1)
    assert.equal(cards[0].draft.name, 'green loafers')
    assert.equal(cards[0].draft.priceMinor, 12495)
    assert.equal(cards[0].source.url, source.url)
    assert.deepEqual(research.get(cards[0].imageId), cards[0])
    assert.deepEqual(Buffer.from(store.productImage(cards[0].imageId)!.bytes), jpeg)
    assert.equal(store.wishlist().length, 0)
    assert.deepEqual(queries, ['лоферы мужские купить карточка товара цена'])
    assert.equal(publicTrendTopic('private-brand лоферы private-notes'), 'лоферы')
  } finally { store.close() }
})
test('schema caps product search and requires a photo to apply a product action', () => {
  assert.equal(toolSchemas.wardrobe_find_trend_items.safeParse({ topic: 'сумки', limit: 7 }).success, false)
  const item = { id: 'w1', name: 'Loafers', category: 'shoes', priceMinor: null, currency: 'USD', priority: 'normal', url, notes: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  assert.equal(actionSchema.safeParse({ kind: 'product', id: 'p', item }).success, false)
  assert.equal(actionSchema.safeParse({ kind: 'purchase', id: 'p', item }).success, true)
  assert.equal(actionSchema.safeParse({ kind: 'product', id: 'p', item, photo: { processing: 'original', display: 'abcd', original: 'abcd', displayType: 'image/jpeg', originalType: 'image/jpeg' } }).success, true)
})
