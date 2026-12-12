import { useEffect, useRef, useState } from 'react'
import type { WardrobeAction, WardrobeChatMessage, WardrobeSource } from '../../../../shared/wardrobe-agent'
import type { SectionDestination } from '../../sectionRoute'
import { formatWearDate } from '../wardrobe/outfitDomain'
import { wardrobeChatAssets } from '../wardrobe/photoTurn'
import { originalPhotoProcessor, PHOTO_ACCEPT } from '../wardrobe/photoProcessor'
import { serverWardrobeRepository, WARDROBE_CHANGED } from '../wardrobe/serverRepository'
import { categories, colors, seasons, type Garment, type GarmentPhoto } from '../wardrobe/types'
import { BlobImage, GarmentImage } from '../wardrobe/ui'
import { saveWishlistPhoto, wishlistPrice } from '../wardrobe/wishlistDomain'
import { Icon } from '../research/icons'
import { safeExternalUrl } from './safeExternalUrl'

const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })

function checkedOn(value?: string) {
  const date = value ? new Date(value) : undefined
  return date && Number.isFinite(date.getTime()) ? shortDate.format(date) : undefined
}

export function ChatPhoto({ id, alt }: { id: string; alt: string }) {
  const [photo, setPhoto] = useState<GarmentPhoto>()
  useEffect(() => {
    let mounted = true
    void wardrobeChatAssets().get(id).then(value => { if (mounted) setPhoto(value?.photo) }).catch(() => undefined)
    return () => { mounted = false }
  }, [id])
  return photo ? <BlobImage blob={photo.display} alt={alt} className="or-photo-preview"/> : null
}

export function Sources({ sources }: { sources: WardrobeSource[] }) {
  const links = new Map<string, WardrobeSource>()
  for (const source of sources) {
    const url = safeExternalUrl(source.url)
    if (url && !links.has(url)) links.set(url, source)
  }
  if (!links.size) return null
  return <div className="or-chat-sources">
    <strong>Источники</strong>
    <ul>{[...links].map(([url, source]) =>
      <li key={url}><a href={url} target="_blank" rel="noopener noreferrer nofollow">
        {source.title || source.sourceName || new URL(url).hostname}<Icon name="arrow" size={13}/>
      </a></li>)}</ul>
  </div>
}

type CardProps = {
  results?: WardrobeChatMessage['results']
  onApplied: (actionId: string, message: string) => void
  onOpenSection: (destination: SectionDestination) => void
}

export default function WardrobeCards({ actions, results, onApplied, onOpenSection }: CardProps & { actions: WardrobeAction[] }) {
  const [garments, setGarments] = useState<Garment[]>()
  const hasOutfit = actions.some(action => action.kind === 'outfit')
  useEffect(() => {
    if (!hasOutfit) return
    let mounted = true
    void serverWardrobeRepository.list().then(items => { if (mounted) setGarments(items) }).catch(() => undefined)
    return () => { mounted = false }
  }, [hasOutfit])
  const cards = [...new Map(actions.map(action => [action.id, action])).values()]
  return <ul className="or-products" aria-label="Предложения для гардероба">{cards.map(action =>
    <ActionCard key={action.id} action={action} applied={results?.[action.id]?.message} garments={garments}
      onApplied={onApplied} onOpenSection={onOpenSection}/>)}</ul>
}

function ActionCard({ action, applied, garments, onApplied, onOpenSection }: Omit<CardProps, 'results'> & {
  action: WardrobeAction; applied?: string; garments?: Garment[]
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const applying = useRef(false)
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const shopping = action.kind === 'product' || action.kind === 'purchase'
  const imageId = shopping ? action.imageId : undefined
  const link = shopping ? safeExternalUrl(action.draft.url) ?? (action.kind === 'product' ? safeExternalUrl(action.source.url) : undefined) : undefined
  const title = action.kind === 'outfit' ? action.name : action.kind === 'wear' ? action.outfitName : action.draft.name
  const label = { product: 'В список желаний', outfit: 'Сохранить образ', purchase: 'В список желаний', garment: 'Добавить с фото', update: 'Применить', wear: 'Отметить выход' }[action.kind]
  const outfitItems = action.kind === 'outfit' && garments
    ? action.garmentIds.flatMap(id => garments.find(item => item.id === id) ?? []) : []
  const outfitMissing = action.kind === 'outfit' && garments && outfitItems.length !== action.garmentIds.length
  let detail: string | undefined
  if (shopping) detail = [action.kind === 'product' ? action.shop : categories[action.draft.category],
    action.kind === 'product' && action.offer
      ? new Intl.NumberFormat('ru-RU', { style: 'currency', currency: action.offer.currency }).format(action.offer.amount)
      : wishlistPrice(action.draft)].filter(Boolean).join(' · ')
  if (action.kind === 'garment' || action.kind === 'update') detail = [categories[action.draft.category], colors[action.draft.color]?.label, seasons[action.draft.season]].filter(Boolean).join(' · ')
  if (action.kind === 'wear') detail = formatWearDate(action.date)
  const priceDate = action.kind === 'product' ? checkedOn(action.source.checkedAt) : undefined

  async function apply(file?: File, cutout = false) {
    if (applying.current || applied) return
    applying.current = true
    setWorking(cutout ? 'Убираю фон…' : 'Сохраняю…')
    setError('')
    try {
      const photo = file ? await originalPhotoProcessor.process(file) : undefined
      const message = shopping && imageId
        ? await saveWishlistPhoto(action, wardrobeChatAssets(), serverWardrobeRepository, cutout)
        : await serverWardrobeRepository.applyAgentAction(action, photo)
      onApplied(action.id, message)
      window.dispatchEvent(new Event(WARDROBE_CHANGED))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось применить действие.')
    } finally {
      applying.current = false
      setWorking('')
    }
  }

  const needsPhoto = action.kind === 'garment' || action.kind === 'update' && action.replacePhoto
  return <li className="or-product">
    <div className="or-product-main">
      {imageId ? <ChatPhoto id={imageId} alt={title}/> : null}
      <div className="or-product-body">
        <strong>{title}</strong>
        {detail && <span>{detail}</span>}
        {priceDate && <span>Цена проверена {priceDate}</span>}
        {action.reason && <p>{action.reason}</p>}
        {link && <a href={link} target="_blank" rel="noopener noreferrer nofollow">Открыть в магазине<Icon name="arrow" size={13}/></a>}
      </div>
    </div>
    {outfitItems.length > 0 && <div className="or-look-preview">{outfitItems.map(garment => <GarmentImage key={garment.id} garment={garment}/>)}</div>}
    {applied || working ? <p className="or-product-status" role="status">{applied || working}</p> : <>
      {error && <p className="or-error" role="alert">{error}</p>}
      <div className="or-product-actions">
        {needsPhoto && <input ref={fileInput} type="file" accept={PHOTO_ACCEPT} hidden onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void apply(file)
        }}/>}
        <button className="or-button" type="button" disabled={outfitMissing} onClick={() => needsPhoto ? fileInput.current?.click() : void apply()}>{label}</button>
        {shopping && imageId && <button className="or-link" type="button" onClick={() => void apply(undefined, true)}>Убрать фон и сохранить</button>}
        {action.kind === 'outfit' && <button className="or-link" type="button" disabled={outfitMissing}
          onClick={() => onOpenSection({ domain: 'wardrobe', wardrobe: { editor: { ids: action.garmentIds, name: action.name } } })}>Изменить образ</button>}
      </div>
    </>}
  </li>
}
