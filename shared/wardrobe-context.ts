import type { WardrobeCategory, WardrobeGarmentDraft } from './wardrobe-agent'

/** One forecast day for the wardrobe «Сегодня» screen. Temperatures in °C, wind in m/s. */
export type WardrobeWeatherDay = {
  date: string
  tMin: number
  tMax: number
  feelsMin: number
  code: number
  label: string
  precipMm: number
  precipChance: number | null
  windMax: number
  snow: boolean
  rain: boolean
}
export type WardrobeWeather = { city: string; source: 'open-meteo'; updatedAt: string; days: WardrobeWeatherDay[] }

/** A garment read from the local SecondBrain wardrobe (~/.wardrobe), ready for the browser catalogue. */
export type SecondBrainGarment = Omit<WardrobeGarmentDraft, 'category'> & {
  sourceId: number
  category: WardrobeCategory
  priceMinor: number | null
  hasCutout: boolean
}
export type SecondBrainImport = { configured: boolean; items: SecondBrainGarment[] }
