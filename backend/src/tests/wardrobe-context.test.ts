import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from '../app.js'
import { parseForecast, WardrobeWeatherService } from '../wardrobe/weather.js'
import { mapCategory, mapColor, mapSeason, SecondBrainWardrobe } from '../wardrobe/secondbrain.js'

const forecast = { daily: {
  time: ['2026-12-08', '2026-12-09'], weather_code: [71, 3], temperature_2m_max: [-1.4, 2.2], temperature_2m_min: [-5.6, -0.4],
  apparent_temperature_min: [-10.2, -4], precipitation_sum: [2.36, 0], precipitation_probability_max: [80, 10], wind_speed_10m_max: [6.4, 3],
} }

void test('weather forecast is parsed into rounded days with snow and rain flags', () => {
  const [snowy, cloudy] = parseForecast(forecast)
  assert.deepEqual(snowy, { date: '2026-12-08', tMin: -6, tMax: -1, feelsMin: -10, code: 71, label: 'Снег', precipMm: 2.4, precipChance: 80, windMax: 6, snow: true, rain: false })
  assert.equal(cloudy.label, 'Пасмурно')
  assert.equal(cloudy.snow, false)
})

void test('weather route caches the forecast and degrades to 503', async () => {
  let calls = 0
  const weather = new WardrobeWeatherService({ city: 'Москва', latitude: 55.7, longitude: 37.6 }, async url => {
    calls++
    assert.match(url, /open-meteo\.com.*latitude=55\.7/)
    return { ok: true, status: 200, json: async () => forecast }
  })
  const app = createApp(undefined, { weather })
  try {
    assert.equal((await app.inject('/api/wardrobe/weather')).json().days.length, 2)
    assert.equal((await app.inject('/api/wardrobe/weather')).json().city, 'Москва')
    assert.equal(calls, 1)
  } finally { await app.close() }
  const broken = createApp(undefined, { weather: new WardrobeWeatherService(undefined, async () => ({ ok: false, status: 500, json: async () => ({}) })) })
  try { assert.equal((await broken.inject('/api/wardrobe/weather')).statusCode, 503) } finally { await broken.close() }
})

void test('SecondBrain categories, colours and seasons map onto the catalogue', () => {
  assert.equal(mapCategory('Джинсы', 'Белые широкие джинсы'), 'bottoms')
  assert.equal(mapCategory('Трикотаж', 'Молочный свитер'), 'tops')
  assert.equal(mapCategory('Верхняя одежда', 'Замшевый харрингтон'), 'outerwear')
  assert.equal(mapColor('тёмно-синий'), 'blue')
  assert.equal(mapColor('молочный'), 'beige')
  assert.equal(mapColor('бирюзовый в клетку'), 'multicolor')
  assert.equal(mapSeason('["весна","лето","осень"]'), 'all')
  assert.equal(mapSeason('["осень","зима"]'), 'winter')
  assert.equal(mapSeason('["весна","осень"]'), 'autumn')
  assert.equal(mapSeason('["лето"]'), 'summer')
})

void test('SecondBrain import lists kept items and serves only known photo files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'secondbrain-'))
  mkdirSync(join(directory, 'photos', 'cutouts'), { recursive: true })
  writeFileSync(join(directory, 'photos', 'cutouts', 'abc.png'), Buffer.from([137, 80, 78, 71]))
  const database = new DatabaseSync(join(directory, 'wardrobe.sqlite'))
  database.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, category TEXT, color TEXT, seasons TEXT, brand TEXT, price INTEGER, material TEXT, notes TEXT, status TEXT, original TEXT, cutout TEXT, cutout_state TEXT);
    INSERT INTO items VALUES (1, 'Чёрные брюки', 'Брюки', 'чёрный', '["осень","зима"]', 'COS', 7990, 'шерсть', NULL, 'keep', NULL, 'abc.png', 'done');
    INSERT INTO items VALUES (2, 'Проданная куртка', 'Верхняя одежда', 'серый', '[]', NULL, NULL, NULL, NULL, 'sold', NULL, 'x.png', 'done');
    INSERT INTO items VALUES (3, 'Опасный путь', 'Трикотаж', 'серый', '[]', NULL, NULL, NULL, NULL, 'keep', NULL, '../secret.png', 'done');`)
  database.close()
  const app = createApp(undefined, { secondBrain: new SecondBrainWardrobe(directory) })
  try {
    const list = (await app.inject('/api/wardrobe/import/secondbrain')).json()
    assert.equal(list.configured, true)
    assert.deepEqual(list.items.map((item: { sourceId: number }) => item.sourceId), [1, 3])
    assert.deepEqual(list.items[0], { sourceId: 1, name: 'Чёрные брюки', category: 'bottoms', color: 'black', season: 'winter', brand: 'COS', notes: 'Материал: шерсть', priceMinor: 799000, hasCutout: true })
    const photo = await app.inject('/api/wardrobe/import/secondbrain/photos/1')
    assert.equal(photo.headers['content-type'], 'image/png')
    assert.equal((await app.inject('/api/wardrobe/import/secondbrain/photos/3')).statusCode, 404)
    assert.equal((await app.inject('/api/wardrobe/import/secondbrain/photos/2')).statusCode, 404)
  } finally { await app.close() }
  const missing = createApp(undefined, { secondBrain: new SecondBrainWardrobe(join(directory, 'nope')) })
  try { assert.deepEqual((await missing.inject('/api/wardrobe/import/secondbrain')).json(), { configured: false, items: [] }) } finally { await missing.close() }
})
