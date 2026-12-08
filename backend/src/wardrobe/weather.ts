import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { WardrobeWeather, WardrobeWeatherDay } from '../../../shared/wardrobe-context.js'

/** WMO weather codes used by Open-Meteo, in the words a stylist would use. */
export function weatherLabel(code: number): string {
  if (code === 0) return 'Ясно'
  if (code <= 2) return 'Переменная облачность'
  if (code === 3) return 'Пасмурно'
  if (code === 45 || code === 48) return 'Туман'
  if (code >= 51 && code <= 57) return 'Морось'
  if (code === 66 || code === 67) return 'Ледяной дождь'
  if (code >= 61 && code <= 65) return 'Дождь'
  if (code >= 71 && code <= 77) return 'Снег'
  if (code >= 80 && code <= 82) return 'Ливень'
  if (code === 85 || code === 86) return 'Снегопад'
  if (code >= 95) return 'Гроза'
  return 'Облачно'
}

const dailySchema = z.object({
  daily: z.object({
    time: z.array(z.string()),
    weather_code: z.array(z.number().nullable()),
    temperature_2m_max: z.array(z.number().nullable()),
    temperature_2m_min: z.array(z.number().nullable()),
    apparent_temperature_min: z.array(z.number().nullable()),
    precipitation_sum: z.array(z.number().nullable()),
    precipitation_probability_max: z.array(z.number().nullable()).optional(),
    wind_speed_10m_max: z.array(z.number().nullable()),
  }),
})

export function parseForecast(body: unknown): WardrobeWeatherDay[] {
  const { daily } = dailySchema.parse(body)
  return daily.time.flatMap((date, index) => {
    const tMax = daily.temperature_2m_max[index]
    const tMin = daily.temperature_2m_min[index]
    if (tMax == null || tMin == null) return []
    const code = daily.weather_code[index] ?? 3
    return [{
      date,
      tMin: Math.round(tMin),
      tMax: Math.round(tMax),
      feelsMin: Math.round(daily.apparent_temperature_min[index] ?? tMin),
      code,
      label: weatherLabel(code),
      precipMm: Math.round((daily.precipitation_sum[index] ?? 0) * 10) / 10,
      precipChance: daily.precipitation_probability_max?.[index] ?? null,
      windMax: Math.round(daily.wind_speed_10m_max[index] ?? 0),
      snow: (code >= 71 && code <= 77) || code === 85 || code === 86,
      rain: (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95,
    }]
  })
}

type Fetcher = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** Open-Meteo needs no key; only the city coordinates leave the server. */
export class WardrobeWeatherService {
  private cache: { at: number; value: WardrobeWeather } | null = null
  constructor(
    private readonly options = {
      city: process.env.WARDROBE_CITY || 'Москва',
      latitude: Number(process.env.WARDROBE_LATITUDE || 55.7558),
      longitude: Number(process.env.WARDROBE_LONGITUDE || 37.6173),
    },
    private readonly fetcher: Fetcher = fetch,
    private readonly ttlMs = 30 * 60_000,
  ) {}

  async forecast(): Promise<WardrobeWeather> {
    if (this.cache && Date.now() - this.cache.at < this.ttlMs) return this.cache.value
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    url.search = new URLSearchParams({
      latitude: String(this.options.latitude),
      longitude: String(this.options.longitude),
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
      wind_speed_unit: 'ms',
      timezone: 'auto',
      past_days: '7',
      forecast_days: '14',
    }).toString()
    const response = await this.fetcher(url.toString(), { signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error(`Open-Meteo ответил ${response.status}`)
    const value: WardrobeWeather = { city: this.options.city, source: 'open-meteo', updatedAt: new Date().toISOString(), days: parseForecast(await response.json()) }
    this.cache = { at: Date.now(), value }
    return value
  }
}

export function registerWardrobeWeatherRoutes(app: FastifyInstance, service: WardrobeWeatherService) {
  app.get('/api/wardrobe/weather', async (_request, reply) => {
    try { return await service.forecast() }
    catch { return reply.code(503).send({ error: 'Прогноз погоды сейчас недоступен. Подборки строятся без него.' }) }
  })
}
