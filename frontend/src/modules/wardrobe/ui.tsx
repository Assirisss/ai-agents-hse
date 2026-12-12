import { useCallback, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { Category, Garment, OutfitLayer } from './types'
import { isStoredPhoto } from './types'
import { colorHex } from './looks'

const paths = {
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>,
  chat: <path d="M4 4h16v12H9l-5 4zM8 8h8m-8 4h5" />,
  heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />,
  left: <path d="m15 6-6 6 6 6" />,
  right: <path d="m9 6 6 6-6 6" />,
  send: <path d="M12 19V5m-6 6 6-6 6 6" />,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="2" /><path d="m4 18 5-5 4 4 3-3 4 4" /></>,
  undo: <path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2" />,
  redo: <path d="m15 7 5 5-5 5m5-5H9a5 5 0 0 0 0 10h2" />,
  trash: <path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13" />,
  snow: <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9 4.5 12 6l3-1.5M9 19.5 12 18l3 1.5" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  cloud: <path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18Z" />,
  rain: <><path d="M7 15h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.5 4.3 4.3 0 0 0 7 15Z" /><path d="m9 18-1 3m5-3-1 3m5-3-1 3" /></>,
  upload: <path d="M12 16V4m-5 5 5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />,
  check: <path d="m5 12 4 4L19 6" />,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M8 3v4M16 3v4M4 10h16" /></>,
} satisfies Record<string, ReactNode>
export type IconName = keyof typeof paths

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

export function weatherIcon(code: number | undefined): IconName {
  if (code === undefined) return 'cloud'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return 'rain'
  return code <= 1 ? 'sun' : 'cloud'
}

/** Binds an object URL to the image element lifetime. */
export function GarmentImage({ garment, alt }: { garment: Pick<Garment, 'photo' | 'name'>; alt?: string }) {
  const photo = garment.photo
  if (isStoredPhoto(photo)) return <img src={photo.displayUrl} className="w-garment" alt={alt ?? garment.name} draggable={false} decoding="async" />
  return <BlobImage blob={photo.display} alt={alt ?? garment.name} />
}
export function BlobImage({ blob, alt, className = 'w-garment' }: { blob: Blob; alt: string; className?: string }) {
  const bind = useCallback((image: HTMLImageElement | null) => {
    if (!image) return
    const url = URL.createObjectURL(blob)
    image.src = url
    return () => URL.revokeObjectURL(url)
  }, [blob])
  return <img ref={bind} className={className} alt={alt} draggable={false} />
}

export function Swatch({ garment }: { garment: Pick<Garment, 'color'> }) {
  return <span className="w-swatch" style={{ background: colorHex(garment.color) }} />
}

export function Studio({ garment, size = '', className = '', children }: { garment?: Garment; size?: '' | 'sm' | 'wide' | 'xl'; className?: string; children?: ReactNode }) {
  return <div className={`w-studio ${size ? `w-studio--${size}` : ''} ${className}`}>{garment ? <GarmentImage garment={garment} /> : null}{children}</div>
}

/** Collage of an outfit. Layers are percentages of a square board. */
export function Board({ layers, garments, variant = '', animate = true }: { layers: OutfitLayer[]; garments: Garment[]; variant?: '' | 'mini' | 'hero' | 'edit'; animate?: boolean }) {
  const catalog = new Map(garments.map(item => [item.id, item]))
  return <div className={`w-board ${variant ? `w-board--${variant}` : ''} ${animate ? '' : 'is-still'}`}>
    {layers.map((layer, index) => {
      const garment = catalog.get(layer.garmentId)
      return garment ? <div key={layer.garmentId} className="w-piece" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.size}%`, zIndex: index + 1, '--i': index } as CSSProperties}><GarmentImage garment={garment} /></div> : null
    })}
  </div>
}

export const CATEGORY_LABEL: Record<Category, string> = { tops: 'Верх', outerwear: 'Верхняя одежда', bottoms: 'Низ', dresses: 'Платья', shoes: 'Обувь', bags: 'Сумки', accessories: 'Аксессуары' }
export const CATEGORY_ORDER: Category[] = ['tops', 'outerwear', 'bottoms', 'dresses', 'shoes', 'bags', 'accessories']

export function plural(value: number, one: string, few: string, many: string) {
  const mod10 = value % 10, mod100 = value % 100
  return mod10 === 1 && mod100 !== 11 ? one : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many
}
export const rub = (minor: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(Math.round(minor / 100)) + ' ₽'

export type Toast = { id: number; text: string; action?: { label: string; run: () => void } }
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const next = useRef(1)
  const push = useCallback((text: string, action?: Toast['action']) => {
    const id = next.current++
    setToasts(current => [...current.slice(-2), { id, text, action }])
    setTimeout(() => setToasts(current => current.filter(item => item.id !== id)), action ? 6000 : 3600)
  }, [])
  const dismiss = useCallback((id: number) => setToasts(current => current.filter(item => item.id !== id)), [])
  return { toasts, push, dismiss }
}
export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return <div className="w-toasts" role="status" aria-live="polite">{toasts.map(toast => <div key={toast.id} className="w-toast"><span>{toast.text}</span>{toast.action ? <button onClick={() => { toast.action!.run(); dismiss(toast.id) }}>{toast.action.label}</button> : null}</div>)}</div>
}

/** Only web links may become an href: stored or model-provided URLs could carry javascript: and similar schemes. */
export const isSafeLink = (url: string) => { try { return ['https:', 'http:'].includes(new URL(url).protocol) } catch { return false } }
