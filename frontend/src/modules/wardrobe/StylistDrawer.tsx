import { useEffect, useRef, useState } from 'react'
import { addDays } from './data'
import type { FormEvent } from 'react'
import Markdown from 'react-markdown'
import { wardrobeDisplayText } from '../../../../shared/wardrobe-display.mjs'
import type { WardrobeAction, WardrobeAgentReply, WardrobeProduct, WardrobeAgentCapabilities, WardrobeAgentProgress, WardrobeChatMessage, WardrobeChatRequest } from '../../../../shared/wardrobe-agent'
import { aiProviderName } from '../../lib/aiProvider'
import { askStylist, conversationHistory, getStylistCapabilities, persistChat, readAgentSnapshot, readChat, traceLabels } from './agentClient'
import { createChatAssets, type ChatAssets } from './chatAssets'
import type { PendingChatPhoto } from './chatPhotos'
import { createChatToolExecutor } from './chatTools'
import { arrangeLook, eventTime, tempRange } from './looks'
import { formatWearDate } from './outfitDomain'
import { originalPhotoProcessor, PHOTO_ACCEPT } from './photoProcessor'
import { useWardrobe } from './store'
import { categories, colors, seasons } from './types'
import type { GarmentPhoto } from './types'
import { BlobImage, Board, Icon, isSafeLink } from './ui'


import { wishlistPrice, saveWishlistPhoto } from './wishlistDomain'

/** A request handed over from another section; `products` are cards already found there, shown again without a new search. */
export type StylistPrompt = { text: string; nonce: number; products?: WardrobeProduct[] }

export default function StylistDrawer({ open, prompt, onClose }: { open: boolean; prompt: StylistPrompt | null; onClose: () => void }) {
  const s = useWardrobe()
  const storageKey = `${s.repository.namespace}:stylist-chat-v1`
  const [messages, setMessages] = useState<WardrobeChatMessage[]>(() => readChat(storageKey))
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<WardrobeAgentProgress[]>([])
  const [photos, setPhotos] = useState<PendingChatPhoto[]>([])
  const [assets] = useState(() => createChatAssets(s.repository.namespace))
  const [capabilities, setCapabilities] = useState<WardrobeAgentCapabilities | null>(null)
  const [results, setResults] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [photoError, setPhotoError] = useState('')
  const request = useRef<AbortController | null>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const sentPrompt = useRef(0)
  const today = s.week.days.find(day => day.date === s.today)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    getStylistCapabilities(controller.signal).then(setCapabilities).catch(() => { if (!controller.signal.aborted) setError('Стилист недоступен: проверь, что запущен backend.') })
    return () => { controller.abort(); request.current?.abort() }
  }, [open])
  useEffect(() => { void persistChat(storageKey, messages).catch(() => undefined) }, [messages, storageKey])
  useEffect(() => { const area = transcript.current; if (area) area.scrollTop = area.scrollHeight }, [messages.length, busy, progress.length])
  useEffect(() => {
    if (!open || window.matchMedia('(pointer: coarse)').matches) return
    const timer = window.setTimeout(() => field.current?.focus(), 350)
    return () => window.clearTimeout(timer)
  }, [open])
  useEffect(() => {
    if (!open || !prompt || prompt.nonce === sentPrompt.current || busy) return
    if (prompt.products?.length) {
      sentPrompt.current = prompt.nonce
      void receive(prompt.text, prompt.products)
      return
    }
    if (!capabilities?.configured) return
    sentPrompt.current = prompt.nonce
    void send(prompt.text)
  })

  function dayContext(): WardrobeChatRequest['dayContext'] {
    if (!today) return undefined
    const tomorrow = s.week.days.find(day => day.date === addDays(s.today, 1))
    return {
      city: s.week.city ?? undefined,
      weather: [today, tomorrow].flatMap((day, index) => day?.weather ? [`${index ? 'завтра' : 'сегодня'}: ${tempRange(day.weather)}, ощущается ${day.weather.feelsMin}°, ${day.weather.label.toLocaleLowerCase('ru')}, ветер ${day.weather.windMax} м/с`] : []).join('; ') || undefined,
      events: [...today.events.map(event => ({ time: eventTime(event), title: event.title.slice(0, 160) })), ...(tomorrow?.events ?? []).map(event => ({ time: `завтра ${eventTime(event)}`.slice(0, 20), title: event.title.slice(0, 160) }))].slice(0, 12),
    }
  }

  async function attach(files: File[]) {
    const selected = files.filter(item => item.type.startsWith('image/')).slice(0, 3 - photos.length)
    if (!selected.length) return
    const fresh: PendingChatPhoto[] = []
    let validationError = ''
    for (const file of selected) {
      try { fresh.push({ id: crypto.randomUUID(), name: file.name, photo: await originalPhotoProcessor.process(file) }) }
      catch (cause) { validationError = cause instanceof Error ? cause.message : 'Не удалось прочитать фото' }
    }
    setPhotoError(validationError)
    setPhotos(current => [...current, ...fresh].slice(0, 3))
  }

  /** Shows cards the general assistant already found, without a new search: the user adds them to the wishlist here. */
  async function receive(text: string, products: WardrobeProduct[]) {
    const createdAt = new Date().toISOString()
    const reply: WardrobeAgentReply = { text: 'Graphite уже нашёл эти товары. Выберите, что сохранить в список желаний.', status: 'completed', provider: null,
      actions: products, sources: [], trace: [], warnings: [] }
    setMessages(current => [...current, { id: crypto.randomUUID(), role: 'user' as const, text, createdAt },
      { id: crypto.randomUUID(), role: 'assistant' as const, text: reply.text, reply, createdAt }].slice(-40))
  }

  async function send(raw: string) {
    const text = raw.trim() || (photos.length ? 'Посмотри на прикреплённые фотографии.' : '')
    if (!text || request.current || !capabilities?.configured) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true); setProgress([]); setError(''); setPhotoError(''); setInput('')
    const attached = [...photos]
    const user: WardrobeChatMessage = { id: crypto.randomUUID(), role: 'user', text, attachments: attached.map(photo => ({ id: photo.id, name: photo.name })), createdAt: new Date().toISOString() }
    const previous = messages
    try {
      for (const photo of attached) await assets.put({ ...photo, createdAt: user.createdAt })
      setMessages(current => [...current, user].slice(-40))
      setPhotos([])
      const references = [...previous.flatMap(message => [...(message.attachments ?? []).map(item => item.id), ...(message.reply?.actions ?? []).flatMap(action => 'imageId' in action && action.imageId ? [action.imageId] : []), ...(message.receipts ?? []).flatMap(item => item.imageId ? [item.imageId] : [])]), ...attached.map(item => item.id)].slice(-12)
      const images = (await Promise.all([...new Set(references)].map(id => assets.get(id)))).filter(item => item !== undefined)
      const apply = async (action: WardrobeAction, photo?: GarmentPhoto) => { const message = await s.repository.applyAgentAction(action, photo); await s.reload(); return message }
      const execute = createChatToolExecutor({ repository: s.repository, assets, allowedImageIds: images.map(image => image.id), apply, onResult: result => {
        if (!result.receipt) return
        const receipt = result.receipt
        setMessages(current => [...current, { id: crypto.randomUUID(), role: 'assistant' as const, text: receipt.summary, receipts: [receipt], createdAt: new Date().toISOString() }].slice(-40))
      } })
      const reply = await askStylist({
        message: text, turnId: user.id, history: conversationHistory(previous), snapshot: await readAgentSnapshot(s.repository), today: s.today,
        allowTrends: true, trendTopic: 'мода и одежда', currentImageIds: attached.map(image => image.id),
        attachments: images.map(image => ({ id: image.id, name: image.name.slice(0, 120), processing: image.photo.processing })), dayContext: dayContext(),
      }, controller.signal, step => { if (!controller.signal.aborted) setProgress(current => [...current, step].slice(-30)) }, execute)
      if (!controller.signal.aborted) setMessages(current => [...current, { id: crypto.randomUUID(), role: 'assistant' as const, text: reply.text, reply, createdAt: new Date().toISOString() }].slice(-40))
    } catch (cause) {
      if (!controller.signal.aborted) { setError(cause instanceof Error ? cause.message : 'Не удалось получить ответ'); setInput(current => current || raw) }
    } finally { if (request.current === controller) { request.current = null; setBusy(false) } }
  }

  async function applyAction(action: WardrobeAction, photo?: GarmentPhoto, cutout = false) {
    setResults(current => ({ ...current, [action.id]: cutout ? 'Убираю фон…' : 'Сохраняю…' }))
    try {
      const message = (action.kind === 'product' || action.kind === 'purchase') && action.imageId
        ? await saveWishlistPhoto(action, assets, s.repository, cutout)
        : await s.repository.applyAgentAction(action, photo)
      setMessages(current => current.map(m => m.reply?.actions.some(a => a.id === action.id)
        ? { ...m, results: { ...m.results, [action.id]: { status: 'applied', message } } } : m))
      await s.reload()
      setResults(current => ({ ...current, [action.id]: message }))
      s.toast(message)
    } catch (cause) { setResults(current => ({ ...current, [action.id]: `⚠ ${cause instanceof Error ? cause.message : 'Не удалось применить'}` })) }
  }

  const starters = ['Найди нейтральную вещь, которой не хватает в гардеробе', 'Найди подходящую куртку на весну']
  const provider = capabilities?.configured ? aiProviderName(capabilities.provider) : null
  const lastTool = [...progress].reverse().find(step => step.phase === 'tool')

  return <aside className={`w-stylist ${open ? 'is-open' : ''}`} inert={!open} aria-hidden={!open} aria-label="Подбор вещей и фото">
    <div className="w-st-h">
      <span className="w-st-av">✦</span>
      <div><div className="w-st-name">Подбор и фото</div><div className="w-st-ctx w-mono">{provider && `${provider} · `}{s.garments.length} вещей в гардеробе</div></div>
      <button className="w-icon-btn" aria-label="Новый диалог" title="Новый диалог" disabled={busy || !messages.length} onClick={() => { setMessages([]); setResults({}) }}><Icon name="undo" /></button>
      <button className="w-icon-btn" aria-label="Закрыть подбор" onClick={onClose}><Icon name="close" /></button>
    </div>
    <div className="w-st-msgs" ref={transcript} role="log" aria-live="polite" aria-busy={busy}>
      {!messages.length ? <div className="w-msg w-msg--ai">
        <div className="w-msg-b"><p>Уточните, какую покупку ищете, или прикрепите фото вещи для распознавания.</p></div>
        <div className="w-msg-chips">{starters.map(text => <button key={text} disabled={!capabilities?.configured} onClick={() => void send(text)}>{text}</button>)}</div>
      </div> : messages.map(message => <div key={message.id} className={`w-msg ${message.role === 'user' ? 'w-msg--me' : 'w-msg--ai'}`}>
        {message.attachments?.length ? <div className="w-msg-photos">{message.attachments.map(attachment => <ChatPhoto key={attachment.id} id={attachment.id} assets={assets} />)}</div> : null}
        {message.role === 'user' ? <div className="w-msg-b">{message.text}</div>
          : <div className="w-msg-b w-md"><Markdown skipHtml allowedElements={['p', 'strong', 'em', 'ul', 'ol', 'li', 'blockquote', 'code', 'a', 'h3', 'h4', 'br']} unwrapDisallowed urlTransform={url => message.reply?.sources.some(source => source.url === url && isSafeLink(url)) ? url : ''} components={{ a: ({ href, children }) => href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span> }}>{wardrobeDisplayText(message.text)}</Markdown></div>}
        {message.receipts?.map(receipt => receipt.garmentId ? <button key={receipt.id} className="w-link" onClick={() => s.openItem(receipt.garmentId!)}>Открыть вещь →</button> : null)}
        {message.reply?.actions.map(action => <ActionCard key={action.id} action={action} assets={assets} result={message.results?.[action.id]?.message ?? results[action.id]} onApply={(photo, cutout) => void applyAction(action, photo, cutout)} />)}
        {message.reply?.sources.length ? <div className="w-sources">{message.reply.sources.filter(source => isSafeLink(source.url)).map(source => <a key={source.id} href={source.url} target="_blank" rel="noopener noreferrer">{source.sourceName}{source.publishedAt ? ` · ${new Date(source.publishedAt).toLocaleDateString('ru', { day: 'numeric', month: 'short' })}` : ''}</a>)}</div> : null}
        {message.reply?.trace.length ? <details className="w-msg-trace"><summary className="w-mono">{['шаги стилиста', aiProviderName(message.reply.provider), message.reply.trace.length].filter(Boolean).join(' · ')}</summary><div className="w-msg-steps">{message.reply.trace.map((step, index) => <span key={index} className={step.status === 'error' ? 'is-err' : ''} title={step.summary}>{traceLabels[step.tool] ?? step.tool}{step.tool === 'wardrobe_search' && step.status === 'ok' ? `: ${step.summary}` : ''}</span>)}</div></details> : null}
      </div>)}
      {busy ? <div className="w-msg w-msg--ai">
        <div className="w-msg-steps">{progress.filter(step => step.phase === 'tool' && step.status !== 'started').slice(-5).map((step, index) => <span key={index}>{traceLabels[step.tool!] ?? step.tool}</span>)}</div>
        <div className="w-typing" aria-label="Стилист думает"><i /><i /><i /></div>
        <span className="w-mono w-faint">{lastTool?.status === 'started' ? traceLabels[lastTool.tool!] ?? 'Работаю с инструментами' : 'Думаю…'}</span>
      </div> : null}
      {capabilities && !capabilities.configured ? <div className="w-msg w-msg--ai"><div className="w-msg-b"><p>Модель стилиста не подключена. Настрой провайдера в backend и перезапусти его.</p></div></div> : null}
    </div>
    {photoError || error ? <p className="w-hint w-st-err">{photoError || error}</p> : null}
    {photos.length ? <div className="w-st-tray">{photos.map(photo => <div key={photo.id} className="w-st-thumb"><BlobImage blob={photo.photo.display} alt={photo.name} /><button aria-label="Убрать фото" onClick={() => setPhotos(current => current.filter(item => item.id !== photo.id))}>×</button></div>)}</div> : null}
    <form className="w-st-in" onSubmit={(event: FormEvent) => { event.preventDefault(); void send(input) }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void attach([...event.dataTransfer.files]) }}>
      <input ref={photoInput} type="file" accept={PHOTO_ACCEPT} multiple hidden onChange={event => { void attach([...event.target.files ?? []]); event.target.value = '' }} />
      <button type="button" className="w-icon-btn" aria-label="Прикрепить фото" title="Фото вещи: распознаю, уберу фон, добавлю" disabled={busy || photos.length >= 3} onClick={() => photoInput.current?.click()}><Icon name="image" /></button>
      <input ref={field} value={input} onChange={event => setInput(event.target.value)} maxLength={3000} disabled={busy} placeholder="Например, льняная рубашка до 5000 ₽" aria-label="Запрос подбора"
        onPaste={event => { const files = [...event.clipboardData.files].filter(file => file.type.startsWith('image/')); if (files.length) { event.preventDefault(); void attach(files) } }} />
      {busy ? <button type="button" className="w-btn w-btn-ghost w-btn-sm" onClick={() => { request.current?.abort(); setError('Запрос остановлен') }}>Стоп</button>
        : <button className="w-icon-btn w-icon-btn--send" aria-label="Отправить" disabled={(!input.trim() && !photos.length) || !capabilities?.configured}><Icon name="send" /></button>}
    </form>
  </aside>
}

function ActionCard({ action, assets, result, onApply }: { action: WardrobeAction; assets: ChatAssets; result?: string; onApply: (photo?: GarmentPhoto, cutout?: boolean) => void }) {
  const s = useWardrobe()
  const photoInput = useRef<HTMLInputElement>(null)
  const title = action.kind === 'outfit' ? action.name : action.kind === 'wear' ? action.outfitName : action.draft.name
  const label = { product: 'Трендовая вещь', outfit: 'Образ', purchase: 'В «Хочу купить»', garment: 'Новая вещь', update: 'Изменение вещи', wear: 'Отметка выхода' }[action.kind]
  const button = { product: 'В список желаний', outfit: 'Сохранить образ', purchase: 'Добавить в желания', garment: 'Добавить фото', update: 'Применить', wear: 'Отметить' }[action.kind]
  const missing = action.kind === 'outfit' && action.garmentIds.some(id => !s.garments.some(item => item.id === id))
  return <div className={`w-st-card ${action.kind === 'product' ? 'w-st-card-product' : ''} ${result ? 'is-done' : ''}`}>
    {'imageId' in action && action.imageId ? <ChatPhoto id={action.imageId} assets={assets} alt={action.draft.name} /> : null}
    {action.kind === 'outfit' ? <div className="w-stage"><Board layers={arrangeLook(action.garmentIds, s.garments)} garments={s.garments} /></div> : null}
    <div className="w-st-card-b">
      <span className="w-kicker">{label}</span>
      <b>{title}</b>
      <p>{action.reason}</p>
      {action.kind === 'product' ? <>
        <p>{isSafeLink(action.draft.url) ? <a className="w-link" href={action.draft.url} target="_blank" rel="noopener noreferrer">{action.shop} ↗</a> : action.shop} · {action.offer ? new Intl.NumberFormat('ru', { style: 'currency', currency: action.offer.currency }).format(action.offer.amount) : 'цена не указана'}</p>
        {isSafeLink(action.source.url) ? <a className="w-link" href={action.source.url} target="_blank" rel="noopener noreferrer">{action.source.sourceName} · {action.source.publishedAt?.slice(0, 10)}</a> : null}
      </> : null}
      {action.kind === 'purchase' ? <p className="w-mono w-faint">{categories[action.draft.category]} · {wishlistPrice(action.draft)}</p> : null}
      {action.kind === 'garment' || action.kind === 'update' ? <p className="w-mono w-faint">{categories[action.draft.category]} · {colors[action.draft.color].label} · {seasons[action.draft.season]}</p> : null}
      {action.kind === 'wear' ? <p className="w-mono w-faint">{formatWearDate(action.date)}</p> : null}
    </div>
    {result ? <p className="w-st-card-res" role="status">{result}</p> : null}
    {!result || result.startsWith('⚠') ? <div className="w-st-card-a">
      {action.kind === 'garment' ? <input ref={photoInput} type="file" accept={PHOTO_ACCEPT} hidden onChange={async event => { const file = event.target.files?.[0]; if (file) onApply(await originalPhotoProcessor.process(file)) }} /> : null}
      <button className="w-btn w-btn-primary w-btn-sm" disabled={missing} onClick={() => action.kind === 'garment' ? photoInput.current?.click() : onApply()}>{button}</button>
      {action.kind === 'product' ? <button className="w-btn w-btn-ghost w-btn-sm" onClick={() => onApply(undefined, true)}>Убрать фон и сохранить</button> : null}
      {action.kind === 'outfit' ? <button className="w-btn w-btn-ghost w-btn-sm" disabled={missing} onClick={() => s.openEditor({ ids: action.garmentIds, name: action.name })}>Изменить</button> : null}
    </div> : null}
  </div>
}

function ChatPhoto({ id, assets, alt = 'Фото из сообщения' }: { id: string; assets: ChatAssets; alt?: string }) {
  const [photo, setPhoto] = useState<GarmentPhoto | null>(null)
  useEffect(() => {
    let active = true
    assets.get(id).then(asset => { if (active) setPhoto(asset?.photo ?? null) }).catch(() => undefined)
    return () => { active = false }
  }, [id, assets])
  return photo ? <div className={id.startsWith('product-') ? 'w-product-image' : 'w-studio w-studio--sm'}><BlobImage blob={photo.display} alt={alt} /></div> : null
}
