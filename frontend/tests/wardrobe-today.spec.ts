import { devices, expect, test, type Page } from '@playwright/test'
import type { Occurrence } from '../../shared/planning'
import type { WardrobeWeatherDay } from '../../shared/wardrobe-context'
import type { Garment, Outfit, WearEvent } from '../src/modules/wardrobe/types'

const date = '2026-12-11'
const now = `${date}T12:00:00.000Z`
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2bWQAAAAASUVORK5CYII='
const weather: WardrobeWeatherDay = {
  date, tMin: -8, tMax: -3, feelsMin: -12, code: 71, label: 'Снег', precipMm: 3, precipChance: 75, windMax: 4, snow: true, rain: false,
}

function garment(id: string, name: string, category: Garment['category'], color: Garment['color'] = 'grey'): Garment {
  return { id, name, category, color, season: 'all', brand: '', notes: '', photo: { displayUrl: image, originalUrl: image, processing: 'background-removed' }, createdAt: now, updatedAt: now }
}

function wear(name: string, outfitId: string, ids: string[]): WearEvent {
  return { id: `wear-${outfitId}`, date, outfitId, outfitName: name, combinationKey: JSON.stringify([...ids].sort()), garments: ids.map(id => ({ id, name: id })), createdAt: now }
}

async function openWardrobe(page: Page, garments: Garment[], wears: WearEvent[], events: Occurrence[] = [], outfits: Outfit[] = []) {
  await page.clock.setFixedTime(new Date(now))
  await page.route('**/api/**', async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname === '/api/wardrobe/data/garments') return route.fulfill({ json: garments })
    if (pathname === '/api/wardrobe/data/outfits') return route.fulfill({ json: outfits })
    if (pathname.startsWith('/api/wardrobe/data/outfits/') && request.method() === 'PUT') {
      outfits.push(request.postDataJSON() as Outfit)
      return route.fulfill({ status: 204 })
    }
    if (pathname === '/api/wardrobe/data/wears' && request.method() === 'POST') {
      const outfit = outfits.find(item => item.id === request.postDataJSON().outfitId)!
      const event = wear(outfit.name, outfit.id, outfit.layers.map(layer => layer.garmentId))
      wears.unshift(event)
      return route.fulfill({ json: event })
    }
    if (pathname === '/api/wardrobe/data/wears') return route.fulfill({ json: wears })
    if (['/api/wardrobe/data/plans', '/api/wardrobe/data/wishlist'].includes(pathname)) return route.fulfill({ json: [] })
    if (pathname === '/api/wardrobe/weather') return route.fulfill({ json: { city: 'Москва', source: 'open-meteo', updatedAt: now, days: [weather] } })
    if (pathname === '/api/planning/agenda') return route.fulfill({ json: { from: '2026-12-07', days: [{ date, occurrences: events }], undated: [] } })
    if (pathname === '/api/wardrobe/import/secondbrain') return route.fulfill({ json: { configured: false, items: [] } })
    return route.fulfill({ status: 404, json: { error: 'Запрос не используется в сценарии' } })
  })
  await page.goto('/?section=wardrobe')
}

test('a worn look explains surviving items against live weather and every calendar event', async ({ page }) => {
  const garments = [garment('top', 'Серая футболка', 'tops'), garment('bottom', 'Джинсы', 'bottoms', 'blue'), garment('coat', 'Графитовый бомбер', 'outerwear')]
  const ids = ['top', 'bottom', 'deleted-coat']
  const outfit: Outfit = {
    id: 'saved-look', name: 'Образ из истории', notes: 'Погода: Удалённое пальто согреет в любую погоду',
    layers: ids.map((garmentId, index) => ({ garmentId, x: 10 * index, y: 5, size: 40 })), createdAt: now, updatedAt: now,
  }
  const events = Array.from({ length: 5 }, (_, index): Occurrence => ({
    eventId: `event-${index}`, title: index === 4 ? 'Совещание' : `Дело ${index + 1}`, location: '',
    start: `${date}T1${index}:00:00Z`, end: `${date}T1${index}:30:00Z`, allDay: false, calendarId: null, source: 'manual', recurring: false, readOnly: false,
  }))
  await openWardrobe(page, garments, [wear(outfit.name, outfit.id, ids)], events, [outfit])

  const look = page.getByRole('region', { name: 'Образ дня' })
  await expect(look.getByRole('heading', { name: outfit.name })).toBeVisible()
  await expect(look.getByText('2 вещи из твоего шкафа')).toBeVisible()
  await expect(look.getByRole('button', { name: 'Надето', exact: true })).toBeDisabled()
  await expect(page.getByText(/Основа комплекта.*Серая футболка.*Джинсы/)).toBeVisible()
  await expect(page.getByText(/В комплекте нет верхней одежды/)).toBeVisible()
  await expect(page.getByText(/В гардеробе её нет|Удалённое пальто/)).toHaveCount(0)
  await expect(page.getByText(/Из гардероба можно взять «Графитовый бомбер»/)).toBeVisible()
  await expect(page.getByText('Обувь нужно подобрать отдельно.')).toBeVisible()
  await expect(page.getByText(/Для делового дресс-кода может понадобиться более строгий комплект/)).toBeVisible()
})

test('single-item swaps remain available and marking a variant as worn keeps it selected', async ({ page }) => {
  await openWardrobe(page, [garment('top', 'Свитер', 'tops'), garment('other-top', 'Рубашка', 'tops'), garment('bottom', 'Джинсы', 'bottoms')],
    [wear('Старый удалённый комплект', 'invalid', ['bottom', 'deleted-top'])])

  const look = page.getByRole('region', { name: 'Образ дня' })
  await expect(look.getByText(/вариант 1 из 2/)).toBeVisible()
  await expect(look.getByRole('heading', { name: 'Старый удалённый комплект' })).toHaveCount(0)
  await look.getByRole('button', { name: 'Другой вариант' }).click()
  await expect(look.getByText(/вариант 2 из 2/)).toBeVisible()
  const name = await look.getByRole('heading').textContent()
  await look.getByRole('button', { name: 'Надену это' }).click()
  await expect(look.getByRole('button', { name: 'Надето', exact: true })).toBeDisabled()
  await expect(look.getByRole('heading')).toHaveText(name!)
  await look.getByRole('button', { name: 'Следующий вариант' }).click()
  await expect(look.getByText(/вариант 2 из 2/)).toBeVisible()
  await expect(look.getByRole('heading')).not.toHaveText(name!)
})

for (const device of [
  { name: 'desktop', viewport: { width: 1512, height: 720 }, hasTouch: false, isMobile: false },
  { name: 'iPhone 13 touch', viewport: devices['iPhone 13'].viewport, hasTouch: true, isMobile: true },
]) {
  test.describe(device.name, () => {
    test.use({ viewport: device.viewport, hasTouch: device.hasTouch, isMobile: device.isMobile, reducedMotion: 'reduce' })

    test('the section header stays above the greeting and variant controls remain reachable after scrolling', async ({ page }) => {
      await openWardrobe(page, [garment('top', 'Свитер', 'tops'), garment('other-top', 'Рубашка', 'tops'), garment('bottom', 'Джинсы', 'bottoms'), garment('coat', 'Пальто', 'outerwear')], [])
      const look = page.getByRole('region', { name: 'Образ дня' })
      await expect(look.getByText(/вариант 1 из 3/)).toBeVisible()
      const main = page.locator('#main-content')
      const layout = () => main.evaluate(element => ({
        scrollTop: element.scrollTop,
        overflowX: element.scrollWidth - element.clientWidth,
        headerBottom: element.querySelector('.w-head')!.getBoundingClientRect().bottom,
        greetingTop: element.querySelector('.w-today-head h2')!.getBoundingClientRect().top,
      }))
      const initial = await layout()
      expect(initial.headerBottom).toBeLessThan(initial.greetingTop)
      expect(initial.overflowX).toBeLessThanOrEqual(1)
      const next = look.getByRole('button', { name: 'Другой вариант' })
      if (device.hasTouch) await next.tap()
      else await next.click()
      await expect(look.getByText(/вариант 2 из 3/)).toBeVisible()

      await main.evaluate(element => { element.scrollTop = 120 })
      await expect.poll(async () => (await layout()).scrollTop).toBeGreaterThan(80)
      const scrolled = await layout()
      expect(scrolled.headerBottom).toBeLessThan(scrolled.greetingTop)
      if (device.hasTouch) await next.tap()
      else await next.click()
      await expect(look.getByText(/вариант 3 из 3/)).toBeVisible()
    })
  })
}
