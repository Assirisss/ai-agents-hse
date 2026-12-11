import { createContext, useContext } from 'react'
import type { WeekContext } from './data'
import type { Suggestion, WearStat } from './looks'
import type { Garment, Outfit, WardrobePlan, WardrobeRepository, WearEvent, WishlistDraft, WishlistItem } from './types'

export type EditorRequest = { outfit?: Outfit; ids?: string[]; name?: string; date?: string }
export type AddRequest = { purchase?: WishlistItem }

export type WardrobeStore = {
  repository: WardrobeRepository
  today: string
  garments: Garment[]
  outfits: Outfit[]
  wears: WearEvent[]
  wishlist: WishlistItem[]
  plans: WardrobePlan[]
  stats: Map<string, WearStat>
  week: WeekContext
  newIds: Set<string>
  secondBrain: { configured: boolean; available: number }

  toast: (text: string, action?: { label: string; run: () => void }) => void
  openItem: (id: string) => void
  openEditor: (request: EditorRequest) => void
  openAdd: (request?: AddRequest) => void
  askAssistant: (opener: HTMLElement, prompt: string) => void
  setView: (view: 'today' | 'closet' | 'looks', closetSegment?: 'items' | 'wish' | 'stats') => void

  ensureOutfit: (name: string, ids: string[], notes?: string, favorite?: boolean) => Promise<Outfit>
  wearSuggestion: (suggestion: Suggestion, date: string) => Promise<void>
  likeSuggestion: (suggestion: Suggestion) => Promise<void>
  recordWear: (outfitId: string, date: string) => Promise<void>
  setPlan: (date: string, outfitId: string | null) => Promise<void>
  saveOutfit: (outfit: Outfit) => Promise<void>
  removeOutfit: (id: string) => Promise<void>
  saveGarment: (garment: Garment) => Promise<void>
  addGarments: (garments: Garment[]) => Promise<number>
  removeGarment: (id: string) => Promise<void>
  saveWish: (draft: WishlistDraft, previous?: WishlistItem) => Promise<void>
  removeWish: (id: string) => Promise<void>
  purchaseWish: (id: string, garment: Garment) => Promise<void>
  reload: () => Promise<void>
}

export const WardrobeContext = createContext<WardrobeStore | null>(null)
export function useWardrobe() {
  const store = useContext(WardrobeContext)
  if (!store) throw new Error('WardrobeContext не подключён')
  return store
}
