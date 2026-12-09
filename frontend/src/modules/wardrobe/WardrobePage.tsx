import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AddDialog from './AddDialog'
import ClosetView from './ClosetView'
import { fetchSecondBrain, useWeekContext } from './data'
import { API_ONLINE } from '../../apiRetry'
import ItemSheet from './ItemSheet'
import LookEditor from './LookEditor'
import LooksView from './LooksView'
import { arrangeLook, wearStatsMap } from './looks'
import { combinationKey } from './outfitDomain'
import { moveBrowserWardrobeToServer, serverWardrobeRepository } from './serverRepository'
import { WardrobeContext } from './store'
import type { AddRequest, EditorRequest, WardrobeStore } from './store'
import StylistDrawer, { type StylistPrompt } from './StylistDrawer'
import type { WardrobeProduct } from '../../../../shared/wardrobe-agent'
import TodayView from './TodayView'
import type { Garment, Outfit, WardrobePlan, WardrobeRepository, WearEvent, WishlistItem } from './types'
import { Icon, Toasts, plural, useToasts } from './ui'
import { useLocalDate } from './useLocalDate'
import './wardrobe.css'

type View = 'today' | 'closet' | 'looks'
type Segment = 'items' | 'wish' | 'stats'
const TABS: [View, string][] = [['today', 'Сегодня'], ['closet', 'Вещи'], ['looks', 'Образы']]

export default function WardrobePage({ repository = serverWardrobeRepository, stylistRequest }: { repository?: WardrobeRepository; stylistRequest?: StylistPrompt } = {}) {
  const today = useLocalDate()
  const week = useWeekContext(today)
  const { toasts, push, dismiss } = useToasts()
  const [garments, setGarments] = useState<Garment[]>([])
  const [outfits, setOutfits] = useState<Outfit[]>([])
  const [wears, setWears] = useState<WearEvent[]>([])
  const [wishlist, setWishlist] = useState<WishlistItem[]>([])
  const [plans, setPlans] = useState<WardrobePlan[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  // The open tab is kept in `?wardrobe=` so a reload stays on it.
  const [view, setViewState] = useState<View>(() => {
    const saved = new URLSearchParams(window.location.search).get('wardrobe')
    return saved === 'closet' || saved === 'looks' ? saved : 'today'
  })
  useEffect(() => {
    const url = new URL(window.location.href)
    if (view === 'today') url.searchParams.delete('wardrobe'); else url.searchParams.set('wardrobe', view)
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url)
  }, [view])
  const [segment, setSegment] = useState<Segment>('items')
  const [itemId, setItemId] = useState<string | null>(null)
  const [editor, setEditor] = useState<EditorRequest | null>(null)
  const [add, setAdd] = useState<AddRequest | null>(null)
  const [stylistOpen, setStylistOpen] = useState(false)
  const [prompt, setPrompt] = useState<StylistPrompt | null>(null)
  const [newIds, setNewIds] = useState<Set<string>>(() => new Set())
  const [secondBrain, setSecondBrain] = useState({ configured: false, available: 0 })

  const reload = useCallback(async () => {
    const [items, looks, history, wishes, planned] = await Promise.all([repository.list(), repository.listOutfits(), repository.listWearEvents(), repository.listWishlist(), repository.listPlans()])
    setGarments(items); setOutfits(looks); setWears(history); setWishlist(wishes); setPlans(planned)
  }, [repository])

  useEffect(() => {
    let active = true
    // A one-time move of what older versions kept in this browser; failures leave the browser copy for a later attempt.
    const moved = repository === serverWardrobeRepository ? moveBrowserWardrobeToServer(repository).catch(() => 0) : Promise.resolve(0)
    moved.then(count => { if (count && active) push(`Перенёс в базу ${count} ${plural(count, 'вещь', 'вещи', 'вещей')} из браузера`) })
      .then(reload).then(() => { if (active) setLoading(false) })
      .catch(cause => { if (active) { setLoadError(cause instanceof Error ? cause.message : 'Не удалось открыть гардероб.'); setLoading(false) } })
    const controller = new AbortController()
    void fetchSecondBrain(controller.signal).then(result => { if (active) setSecondBrain({ configured: result.configured, available: result.items.length }) })
    return () => { active = false; controller.abort() }
  }, [reload, repository, push])

  // After the server was away (restart, sleep, no network) the wardrobe loads again by itself:
  // when the server answers again, when the tab is shown and, while it shows an error, every 10 s.
  useEffect(() => {
    let busy = false
    async function recover(onlyIfFailed: boolean) {
      if (busy || (onlyIfFailed && !loadError)) return
      busy = true
      try { await reload(); setLoadError('') } catch { /* keep the current view; the next signal tries again */ } finally { busy = false }
    }
    const onOnline = () => void recover(false)
    const onVisible = () => { if (document.visibilityState === 'visible') void recover(true) }
    window.addEventListener(API_ONLINE, onOnline)
    document.addEventListener('visibilitychange', onVisible)
    const timer = loadError ? window.setInterval(() => void recover(true), 10_000) : undefined
    return () => { window.removeEventListener(API_ONLINE, onOnline); document.removeEventListener('visibilitychange', onVisible); window.clearInterval(timer) }
  }, [reload, loadError])

  const known = useMemo(() => new Set(garments.map(item => item.id)), [garments])
  const importable = secondBrain.configured ? Math.max(0, secondBrain.available - garments.filter(item => item.source?.kind === 'secondbrain').length) : 0
  const stats = useMemo(() => wearStatsMap(garments, wears, today), [garments, wears, today])

  const closeAll = useCallback(() => { setItemId(null); setStylistOpen(false) }, [])
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setItemId(null); setStylistOpen(open => !open) }
      else if (event.key === 'Escape') {
        if (editor) setEditor(null)
        else if (add) setAdd(null)
        else closeAll()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editor, add, closeAll])

  const openStylist = useCallback((text?: string, products?: WardrobeProduct[]) => {
    setItemId(null)
    setStylistOpen(true)
    if (text) setPrompt({ text, nonce: Date.now(), products })
  }, [])
  const consumed = useRef<number | null>(null)
  useEffect(() => {
    if (!stylistRequest || loading || loadError || consumed.current === stylistRequest.nonce) return
    consumed.current = stylistRequest.nonce
    openStylist(stylistRequest.text, stylistRequest.products)
  }, [stylistRequest, loading, loadError, openStylist])

  const store: WardrobeStore = {
    repository, today, garments, outfits, wears, wishlist, plans, stats, week, newIds,
    secondBrain: { configured: secondBrain.configured, available: importable },
    toast: push,
    openItem: id => { setStylistOpen(false); setItemId(id) },
    openEditor: request => { setItemId(null); setEditor(request) },
    openAdd: request => setAdd(request ?? {}),
    openStylist,
    setView: (next, nextSegment) => { setViewState(next); if (nextSegment) setSegment(nextSegment) },

    async ensureOutfit(name, ids, notes = '', favorite) {
      const key = combinationKey(ids.map(garmentId => ({ garmentId })))
      const existing = outfits.find(outfit => combinationKey(outfit.layers) === key)
      if (existing) {
        if (favorite && !existing.favorite) { const updated = { ...existing, favorite: true, updatedAt: new Date().toISOString() }; await repository.saveOutfit(updated); setOutfits(current => current.map(item => item.id === updated.id ? updated : item)); return updated }
        return existing
      }
      const now = new Date().toISOString()
      const outfit: Outfit = { id: crypto.randomUUID(), name, notes: notes.slice(0, 1000), layers: arrangeLook(ids, garments), createdAt: now, updatedAt: now, favorite }
      await repository.saveOutfit(outfit)
      setOutfits(current => [outfit, ...current])
      return outfit
    },
    async wearSuggestion(suggestion, date) {
      try {
        const outfit = await store.ensureOutfit(suggestion.name, suggestion.garmentIds, suggestion.reasons.map(reason => `${reason.kind}: ${reason.text}`).join('\n'))
        if (date > today) { await store.setPlan(date, outfit.id); push('Запланировано. Образ появится в планере') }
        else await store.recordWear(outfit.id, date)
      } catch (cause) { push(cause instanceof Error ? cause.message : 'Не удалось сохранить') }
    },
    async likeSuggestion(suggestion) {
      try { await store.ensureOutfit(suggestion.name, suggestion.garmentIds, suggestion.reasons.map(reason => `${reason.kind}: ${reason.text}`).join('\n'), true); push('Сохранено в «Образы»', { label: 'Открыть', run: () => setViewState('looks') }) }
      catch (cause) { push(cause instanceof Error ? cause.message : 'Не удалось сохранить') }
    },
    async recordWear(outfitId, date) {
      try {
        const event = await repository.recordWear(outfitId, date)
        setWears(current => [event, ...current.filter(item => item.id !== event.id)])
        push(date === today ? 'Отмечено: сегодня в этом образе' : 'Выход отмечен', { label: 'Отменить', run: () => { void repository.removeWearEvent(event.id).then(() => setWears(current => current.filter(item => item.id !== event.id))) } })
      } catch (cause) { push(cause instanceof Error ? cause.message : 'Не удалось отметить выход') }
    },
    async setPlan(date, outfitId) {
      await repository.setPlan(date, outfitId)
      setPlans(current => outfitId ? [...current.filter(plan => plan.date !== date), { date, outfitId, createdAt: new Date().toISOString() }] : current.filter(plan => plan.date !== date))
    },
    async saveOutfit(outfit) {
      await repository.saveOutfit(outfit)
      setOutfits(current => [outfit, ...current.filter(item => item.id !== outfit.id)])
    },
    async removeOutfit(id) {
      await repository.removeOutfit(id)
      setOutfits(current => current.filter(item => item.id !== id))
      for (const plan of plans.filter(item => item.outfitId === id)) await repository.setPlan(plan.date, null)
      setPlans(current => current.filter(plan => plan.outfitId !== id))
      push('Образ удалён. Прошлые выходы остались в истории')
    },
    async saveGarment(garment) {
      await repository.save(garment)
      setGarments(current => current.map(item => item.id === garment.id ? garment : item))
    },
    async addGarments(items) {
      const added = await repository.addMany(items)
      setNewIds(current => new Set([...current, ...items.map(item => item.id).filter(id => !known.has(id))]))
      await reload()
      setViewState('closet'); setSegment('items')
      return added
    },
    async removeGarment(id) {
      await repository.remove(id)
      setGarments(current => current.filter(item => item.id !== id))
      push('Вещь удалена. История выходов сохранена')
    },
    async saveWish(draft, previous) {
      const now = new Date().toISOString()
      const item = await repository.saveWishlistItem({ ...draft, id: previous?.id ?? crypto.randomUUID(), status: previous?.status ?? 'planned', garmentId: previous?.garmentId, createdAt: previous?.createdAt ?? now, updatedAt: now })
      setWishlist(current => [item, ...current.filter(value => value.id !== item.id)])
      push(previous ? 'Изменения сохранены' : 'Добавлено в «Хочу купить»')
    },
    async removeWish(id) {
      await repository.removeWishlistItem(id)
      setWishlist(current => current.filter(item => item.id !== id))
    },
    async purchaseWish(id, garment) {
      const result = await repository.purchaseWishlistItem(id, garment)
      setNewIds(current => new Set(current).add(result.garment.id))
      await reload()
      setViewState('closet'); setSegment('items')
    },
    reload,
  }

  return <WardrobeContext.Provider value={store}>
    <section className="w-root" aria-labelledby="wardrobe-title">
      <header className="w-head">
        <div className="w-title"><span className="w-kicker">Личное пространство · Graphite</span><h1 className="w-display" id="wardrobe-title">Гардероб</h1></div>
        <nav className="w-tabs" role="tablist" aria-label="Разделы гардероба">
          {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={view === id} className={view === id ? 'is-on' : ''} onClick={() => setViewState(id)}>{label}</button>)}
        </nav>
        <div className="w-actions"><button className="w-btn w-btn-ghost" disabled={loading || !!loadError} onClick={() => setAdd({})}><Icon name="plus" />Добавить вещи</button></div>
      </header>

      {loading ? <div className="w-empty"><span className="w-kicker">Открываю гардероб…</span></div>
        : loadError ? <div className="w-empty"><h2 className="w-display">Гардероб не открылся</h2><p>{loadError}</p><p className="w-kicker">Пробую снова каждые 10 секунд</p></div>
        : view === 'today' ? <TodayView key={today} /> : view === 'closet' ? <ClosetView segment={segment} onSegment={setSegment} /> : <LooksView />}

      <button className="w-orb" onClick={() => { setItemId(null); setStylistOpen(open => !open) }} aria-label="Открыть стилиста" aria-expanded={stylistOpen}>
        <span className="w-orb-spark">✦</span><span className="w-orb-text">Спросить стилиста</span><kbd>⌘K</kbd>
      </button>
      <div className={`w-scrim ${itemId || stylistOpen ? 'is-on' : ''}`} onClick={closeAll} />
      <ItemSheet id={itemId} onClose={() => setItemId(null)} />
      <StylistDrawer open={stylistOpen} prompt={prompt} onClose={() => setStylistOpen(false)} />
      {add ? <AddDialog purchase={add.purchase} onClose={() => setAdd(null)} /> : null}
      {editor ? <LookEditor request={editor} onClose={() => setEditor(null)} /> : null}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </section>
  </WardrobeContext.Provider>
}
