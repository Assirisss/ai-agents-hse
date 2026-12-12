import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import type { WardrobePhotoUpload } from '../../../shared/wardrobe-data.js'
import { createApp } from '../app.js'
import { SecondBrainWardrobe } from '../wardrobe/secondbrain.js'
import { WardrobeStore } from '../wardrobe/store.js'

const png = async (color = '#335577') => sharp({ create: { width: 40, height: 50, channels: 4, background: color } }).png().toBuffer()
const photo = async () => {
  const bytes = (await png()).toString('base64')
  return { processing: 'original' as const, display: bytes, displayType: 'image/png' as const, original: bytes, originalType: 'image/png' as const }
}
const at = '2026-12-01T10:00:00.000Z'
const garment = (id: string, name = 'Серый свитер', category = 'tops') => ({ id, name, category, color: 'grey', season: 'all', brand: '', notes: '', priceMinor: 500000, createdAt: at, updatedAt: at })
const outfit = (id: string, ids: string[]) => ({ id, name: 'Будни', notes: '', layers: ids.map((garmentId, index) => ({ garmentId, x: index * 30, y: 0, size: 30 })), createdAt: at, updatedAt: at })

function setup(path = ':memory:') {
  const store = new WardrobeStore(path, () => new Date('2026-12-08T12:00:00Z'))
  return { app: createApp(undefined, { wardrobeStore: store }), store }
}

void test('stylist uploads reuse exact original bytes, upgrade an existing photo and keep its identity on retry', async t => {
  const { app } = setup()
  t.after(() => app.close())
  const original = await photo()
  const existing = { ...garment('existing', 'Ветровка', 'outerwear'), notes: 'Моя заметка' }
  const cutout: WardrobePhotoUpload = { ...original, processing: 'background-removed', display: (await png('#00aaff00')).toString('base64') }
  const put = await app.inject({ method: 'PUT', url: '/api/wardrobe/data/garments/existing', payload: { garment: existing, photo: original } })
  assert.equal(put.statusCode, 200)
  const add = (id: string, upload: WardrobePhotoUpload = original) => app.inject({
    method: 'POST', url: '/api/wardrobe/data/actions', payload: { id, kind: 'garment', garment: garment('stylist-' + id, 'Распознанная куртка', 'outerwear'), photo: upload },
  })
  const results = await Promise.all([add('raw-again'), add('cutout', cutout), add('other-chat', cutout)])
  for (const response of [...results, await add('other-chat', cutout)]) {
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().recordId, 'existing')
  }
  assert.match((await add('raw-later')).json().message, /уже в гардеробе/)
  const [stored, ...duplicates] = (await app.inject('/api/wardrobe/data/garments')).json()
  assert.deepEqual(duplicates, [])
  assert.equal(stored.name, existing.name)
  assert.equal(stored.notes, existing.notes)
  assert.equal(stored.createdAt, existing.createdAt)
  assert.notEqual(stored.updatedAt, existing.updatedAt)
  assert.equal(stored.photo.processing, 'background-removed')
  assert.equal((await app.inject(stored.photo.originalUrl)).rawPayload.toString('base64'), original.original)
  assert.equal((await app.inject(stored.photo.displayUrl)).rawPayload.toString('base64'), cutout.display)
})

void test('garments are stored with their photo and survive a restart of the database', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'wardrobe-')), 'wardrobe.sqlite')
  const first = setup(path)
  try {
    assert.equal((await first.app.inject({ method: 'PUT', url: '/api/wardrobe/data/garments/g1', payload: { garment: garment('g1'), photo: await photo() } })).statusCode, 200)
    const missingPhoto = await first.app.inject({ method: 'PUT', url: '/api/wardrobe/data/garments/g2', payload: { garment: garment('g2') } })
    assert.equal(missingPhoto.statusCode, 400)
  } finally { await first.app.close() }
  const second = setup(path)
  try {
    const [saved] = (await second.app.inject('/api/wardrobe/data/garments')).json()
    assert.equal(saved.name, 'Серый свитер')
    assert.match(saved.photo.displayUrl, /^\/api\/wardrobe\/data\/garments\/g1\/photo\/display\?v=/)
    const image = await second.app.inject(saved.photo.displayUrl)
    assert.equal(image.headers['content-type'], 'image/png')
    assert.match(String(image.headers['cache-control']), /immutable/)
    // Editing text keeps the stored photo.
    assert.equal((await second.app.inject({ method: 'PUT', url: '/api/wardrobe/data/garments/g1', payload: { garment: { ...garment('g1', 'Свитер'), updatedAt: '2026-12-02T10:00:00.000Z' } } })).statusCode, 200)
    assert.equal((await second.app.inject('/api/wardrobe/data/garments')).json()[0].photo.displayUrl, saved.photo.displayUrl)
  } finally { await second.app.close() }
})

void test('photos must really be images of the declared type', async () => {
  const { app } = setup()
  try {
    const fake = Buffer.from('<svg onload="alert(1)"/>').toString('base64')
    const response = await app.inject({ method: 'PUT', url: '/api/wardrobe/data/garments/g1', payload: { garment: garment('g1'), photo: { ...(await photo()), display: fake } } })
    assert.equal(response.statusCode, 400)
    assert.equal((await app.inject('/api/wardrobe/data/garments')).json().length, 0)
  } finally { await app.close() }
})

void test('outfits, wears and plans keep references valid', async () => {
  const { app } = setup()
  try {
    for (const id of ['top', 'jeans']) await app.inject({ method: 'PUT', url: `/api/wardrobe/data/garments/${id}`, payload: { garment: garment(id), photo: await photo() } })
    assert.equal((await app.inject({ method: 'PUT', url: '/api/wardrobe/data/outfits/o1', payload: outfit('o1', ['top', 'ghost']) })).statusCode, 409)
    assert.equal((await app.inject({ method: 'PUT', url: '/api/wardrobe/data/outfits/o1', payload: outfit('o1', ['top', 'jeans']) })).statusCode, 200)
    const wear = (await app.inject({ method: 'POST', url: '/api/wardrobe/data/wears', payload: { outfitId: 'o1', date: '2026-12-08' } })).json()
    assert.equal(wear.combinationKey, JSON.stringify(['jeans', 'top']))
    assert.equal((await app.inject({ method: 'POST', url: '/api/wardrobe/data/wears', payload: { outfitId: 'o1', date: '2026-12-08' } })).json().id, wear.id)
    assert.equal((await app.inject({ method: 'POST', url: '/api/wardrobe/data/wears', payload: { outfitId: 'o1', date: '2026-12-20' } })).statusCode, 400)
    assert.equal((await app.inject({ method: 'PUT', url: '/api/wardrobe/data/plans/2026-12-10', payload: { outfitId: 'o1' } })).statusCode, 200)
    assert.equal((await app.inject({ method: 'PUT', url: '/api/wardrobe/data/plans/2026-12-11', payload: { outfitId: 'missing' } })).statusCode, 409)
    await app.inject({ method: 'DELETE', url: '/api/wardrobe/data/outfits/o1' })
    const all = (await app.inject('/api/wardrobe/data')).json()
    assert.equal(all.plans.length, 0, 'a deleted outfit takes its plans with it')
    assert.equal(all.wears.length, 1, 'history stays')
    await app.inject({ method: 'DELETE', url: `/api/wardrobe/data/wears?id=${encodeURIComponent(wear.id)}` })
    assert.equal((await app.inject('/api/wardrobe/data/wears')).json().length, 0)
  } finally { await app.close() }
})

void test('wishlist rejects unsafe links and a purchase becomes a garment once', async () => {
  const { app } = setup()
  try {
    const item = { id: 'w1', name: 'Ботинки', category: 'shoes', priceMinor: 1500000, currency: 'RUB', priority: 'high', url: 'javascript:alert(1)', notes: '', createdAt: at, updatedAt: at }
    assert.equal((await app.inject({ method: 'PUT', url: '/api/wardrobe/data/wishlist/w1', payload: item })).statusCode, 400)
    assert.equal((await app.inject({ method: 'PUT', url: '/api/wardrobe/data/wishlist/w1', payload: { ...item, url: 'https://shop.example/boots' } })).json().status, 'planned')
    const payload = { garment: garment('boots', 'Ботинки', 'shoes'), photo: await photo() }
    const bought = (await app.inject({ method: 'POST', url: '/api/wardrobe/data/wishlist/w1/purchase', payload })).json()
    assert.equal(bought.item.status, 'purchased')
    assert.equal((await app.inject({ method: 'POST', url: '/api/wardrobe/data/wishlist/w1/purchase', payload })).json().garment.id, 'boots')
    assert.equal((await app.inject('/api/wardrobe/data/garments')).json().length, 1)
  } finally { await app.close() }
})

void test('stylist actions apply once and check that data did not change meanwhile', async () => {
  const { app } = setup()
  try {
    await app.inject({ method: 'PUT', url: '/api/wardrobe/data/garments/top', payload: { garment: garment('top'), photo: await photo() } })
    const action = { id: 'a1', kind: 'outfit', outfit: outfit('stylist-a1', ['top']) }
    assert.match((await app.inject({ method: 'POST', url: '/api/wardrobe/data/actions', payload: action })).json().message, /сохранён/)
    assert.match((await app.inject({ method: 'POST', url: '/api/wardrobe/data/actions', payload: action })).json().message, /уже выполнено/)
    const stale = { id: 'a2', kind: 'update', garment: garment('top', 'Новое имя'), expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }
    assert.equal((await app.inject({ method: 'POST', url: '/api/wardrobe/data/actions', payload: stale })).statusCode, 409)
    assert.equal((await app.inject('/api/wardrobe/data/garments')).json()[0].name, 'Серый свитер')
  } finally { await app.close() }
})

void test('SecondBrain import copies items with photos into the database once', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'secondbrain-'))
  mkdirSync(join(directory, 'photos', 'cutouts'), { recursive: true })
  writeFileSync(join(directory, 'photos', 'cutouts', 'a.png'), await png('#aa3322'))
  const database = new DatabaseSync(join(directory, 'wardrobe.sqlite'))
  database.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, category TEXT, color TEXT, seasons TEXT, brand TEXT, price REAL, material TEXT, notes TEXT,
    original TEXT, cutout TEXT, cutout_state TEXT, status TEXT);
    INSERT INTO items VALUES (7, 'Красный свитер', 'Свитер', 'красный', '["осень"]', 'COS', 5000, NULL, NULL, NULL, 'a.png', 'done', 'keep');
    INSERT INTO items VALUES (8, 'Без фото', 'Свитер', 'серый', '[]', NULL, NULL, NULL, NULL, 'missing.png', NULL, NULL, 'keep');`)
  database.close()
  const store = new WardrobeStore()
  const app = createApp(undefined, { wardrobeStore: store, secondBrain: new SecondBrainWardrobe(directory) })
  try {
    const report = (await app.inject({ method: 'POST', url: '/api/wardrobe/data/import/secondbrain' })).json()
    assert.equal(report.added, 1)
    assert.equal(report.failed.length, 1)
    assert.equal((await app.inject({ method: 'POST', url: '/api/wardrobe/data/import/secondbrain' })).json().added, 0)
    const [item] = (await app.inject('/api/wardrobe/data/garments')).json()
    assert.equal(item.id, 'sb-7')
    assert.equal(item.photo.processing, 'background-removed')
    assert.equal((await app.inject(item.photo.displayUrl)).headers['content-type'], 'image/webp')
  } finally { await app.close() }
})

void test('pre-photo wishlist survives migration; photo, receipt and cutout survive edits and restart', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'wishlist-')), 'wardrobe.sqlite')
  const item = { id: 'old', name: 'Лоферы', category: 'shoes', priceMinor: 12500, currency: 'EUR', priority: 'normal', url: 'https://shop.example/loafers', notes: 'Тренд', status: 'planned', createdAt: at, updatedAt: at }
  const old = new DatabaseSync(path)
  old.exec('CREATE TABLE wishlist (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL)')
  old.prepare('INSERT INTO wishlist VALUES(?,?,?)').run(item.id, JSON.stringify(item), at)
  old.close()
  const { app } = setup(path)
  const original = await photo()
  const payload = { kind: 'product', id: 'action', item: { ...item, id: 'new' }, photo: { ...original, processing: 'background-removed', display: (await png('#ffaa22')).toString('base64') } }
  try {
    assert.deepEqual((await app.inject('/api/wardrobe/data/wishlist')).json(), [item])
    for (let i = 0; i < 2; i++) assert.equal((await app.inject({ method: 'POST', url: '/api/wardrobe/data/actions', payload })).statusCode, 200)
    assert.equal((await app.inject({ method: 'PUT', url: '/api/wardrobe/data/wishlist/new', payload: { ...item, id: 'new', notes: 'Изменено' } })).statusCode, 200)
  } finally { await app.close() }
  const second = setup(path)
  try {
    const rows = (await second.app.inject('/api/wardrobe/data/wishlist')).json()
    assert.equal(rows.length, 2)
    const saved = rows.find((row: typeof item) => row.id === 'new')
    assert.equal(saved.photo.processing, 'background-removed')
    assert.equal(saved.notes, 'Изменено')
    assert.deepEqual((await second.app.inject(saved.photo.displayUrl)).rawPayload, Buffer.from(payload.photo.display, 'base64'))
    assert.deepEqual((await second.app.inject(saved.photo.originalUrl)).rawPayload, Buffer.from(original.original, 'base64'))
  } finally { await second.app.close() }
})
