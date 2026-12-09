import { useEffect, useMemo, useRef, useState } from 'react'
import type { Agenda, Occurrence } from '../../../../shared/planning'
import type { SecondBrainGarment, SecondBrainImport, WardrobeWeather, WardrobeWeatherDay } from '../../../../shared/wardrobe-context'
import type { DayContext } from './looks'
import { localDate } from './outfitDomain'
import type { Garment, WardrobeRepository } from './types'
import { API_ONLINE } from '../../apiRetry'

export function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00`)
  value.setDate(value.getDate() + days)
  return localDate(value)
}
export function mondayOf(date: string) {
  const day = new Date(`${date}T12:00:00`).getDay()
  return addDays(date, -((day + 6) % 7))
}
export const weekdayShort = (date: string) => new Intl.DateTimeFormat('ru', { weekday: 'short' }).format(new Date(`${date}T12:00:00`)).replace('.', '')
export const dayNumber = (date: string) => new Date(`${date}T12:00:00`).getDate()
export const longDate = (date: string) => new Intl.DateTimeFormat('ru', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${date}T12:00:00`))

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) throw new Error(body?.error || 'Сервис недоступен')
  return body as T
}

export type WeekContext = {
  days: DayContext[]
  city: string | null
  weatherError: string
  calendarError: string
  loading: boolean
}

/** Real weather and calendar for the seven days of the week that contains `today`. */
export function useWeekContext(today: string): WeekContext {
  const monday = mondayOf(today)
  const [weather, setWeather] = useState<WardrobeWeather | null>(null)
  const [agenda, setAgenda] = useState<Agenda | null>(null)
  const [weatherError, setWeatherError] = useState('')
  const [calendarError, setCalendarError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const failed = !!weatherError || !!calendarError
  const loadedAt = useRef(0)
  // Weather and the calendar are asked again: every 30 min, when the tab is shown after 10 min,
  // when the server is back after an outage and, after a failure, every 20 s.
  useEffect(() => {
    const again = () => setRefresh(value => value + 1)
    const onVisible = () => { if (document.visibilityState === 'visible' && (failed || Date.now() - loadedAt.current > 10 * 60_000)) again() }
    window.addEventListener(API_ONLINE, again)
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(again, failed ? 20_000 : 30 * 60_000)
    return () => { window.removeEventListener(API_ONLINE, again); document.removeEventListener('visibilitychange', onVisible); window.clearInterval(timer) }
  }, [failed])
  useEffect(() => {
    const controller = new AbortController()
    loadedAt.current = Date.now()
    if (!refresh) setLoading(true)
    const weatherRequest = getJson<WardrobeWeather>('/api/wardrobe/weather', controller.signal)
      .then(value => { setWeather(value); setWeatherError('') })
      .catch(cause => { if (!controller.signal.aborted) setWeatherError(cause instanceof Error ? cause.message : 'Прогноз недоступен') })
    const agendaRequest = getJson<Agenda>(`/api/planning/agenda?from=${monday}&days=7`, controller.signal)
      .then(value => { setAgenda(value); setCalendarError('') })
      .catch(() => { if (!controller.signal.aborted) setCalendarError('Календарь недоступен') })
    void Promise.allSettled([weatherRequest, agendaRequest]).then(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [monday, refresh])
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => {
    const date = addDays(monday, index)
    const day: WardrobeWeatherDay | undefined = weather?.days.find(item => item.date === date)
    const events: Occurrence[] = agenda?.days.find(item => item.date === date)?.occurrences ?? []
    return { date, weather: day, events }
  }), [monday, weather, agenda])
  return { days, city: weather?.city ?? null, weatherError, calendarError, loading }
}

export async function fetchSecondBrain(signal: AbortSignal): Promise<SecondBrainImport> {
  try { return await getJson<SecondBrainImport>('/api/wardrobe/import/secondbrain', signal) }
  catch { return { configured: false, items: [] } }
}

/** Large studio cutouts are kept as the original; the catalogue shows a lighter copy. */
export async function displayCopy(blob: Blob, max = 900): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  try {
    const ratio = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
    if (ratio === 1) return blob
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * ratio)
    canvas.height = Math.round(bitmap.height * ratio)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Не удалось подготовить фото')), 'image/png'))
  } finally { bitmap.close() }
}

export async function importSecondBrain(items: SecondBrainGarment[], repository: WardrobeRepository, existing: Garment[], onProgress: (done: number, total: number) => void, signal: AbortSignal) {
  const known = new Set(existing.map(item => item.id))
  const fresh = items.filter(item => !known.has(`sb-${item.sourceId}`))
  const garments: Garment[] = []
  for (const [index, item] of fresh.entries()) {
    signal.throwIfAborted()
    const response = await fetch(`/api/wardrobe/import/secondbrain/photos/${item.sourceId}`, { signal })
    if (!response.ok) continue
    const original = await response.blob()
    const now = new Date(Date.now() - (fresh.length - index) * 1000).toISOString()
    garments.push({
      id: `sb-${item.sourceId}`, name: item.name, category: item.category, color: item.color, season: item.season,
      brand: item.brand, notes: item.notes, priceMinor: item.priceMinor, source: { kind: 'secondbrain', id: item.sourceId },
      photo: { original, display: await displayCopy(original), processing: item.hasCutout ? 'background-removed' : 'original' },
      createdAt: now, updatedAt: now,
    })
    onProgress(index + 1, fresh.length)
  }
  return repository.addMany(garments)
}

export const todayString = () => localDate()
