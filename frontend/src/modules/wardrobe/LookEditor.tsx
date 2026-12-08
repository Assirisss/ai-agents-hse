import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { arrangeLook, completeLook } from './looks'
import { fitLayer, MAX_LAYER_SIZE, MIN_LAYER_SIZE } from './outfitDomain'
import { useWardrobe } from './store'
import type { EditorRequest } from './store'
import type { Category, Outfit, OutfitLayer } from './types'
import { CATEGORY_LABEL, CATEGORY_ORDER, GarmentImage, Icon, Studio, plural } from './ui'
import { useLayerHistory } from './useLayerHistory'

export default function LookEditor({ request, onClose }: { request: EditorRequest; onClose: () => void }) {
  const s = useWardrobe()
  const initial = useMemo(() => request.outfit?.layers ?? arrangeLook(request.ids ?? [], s.garments), [request, s.garments])
  const history = useLayerHistory(initial)
  const layers = history.layers
  const [name, setName] = useState(request.outfit?.name ?? request.name ?? '')
  const [selected, setSelected] = useState<string | null>(null)
  const [tray, setTray] = useState<Category | 'all'>('all')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const board = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const ids = layers.map(layer => layer.garmentId)
  const today = s.week.days.find(day => day.date === s.today)

  const set = (next: OutfitLayer[]) => { history.set(next); setError('') }
  function add(id: string) {
    const placed = arrangeLook([...ids, id], s.garments).find(layer => layer.garmentId === id)
    if (placed) set([...layers, placed])
  }
  function toggle(id: string) {
    if (ids.includes(id)) { set(layers.filter(layer => layer.garmentId !== id)); if (selected === id) setSelected(null) }
    else { add(id); setSelected(id) }
  }
  function complete() {
    const { added, missing } = completeLook(ids, s.garments, today, s.stats)
    if (added.length) {
      let next = [...layers]
      for (const item of added) {
        const placed = arrangeLook([...next.map(layer => layer.garmentId), item.id], s.garments).find(layer => layer.garmentId === item.id)
        if (placed) next = [...next, placed]
      }
      set(next)
    }
    const said = added.length ? `Добавил: ${added.map(item => item.name.toLocaleLowerCase('ru')).join(', ')}` : 'Из того, что есть, добавить нечего'
    s.toast(missing.length ? `${said}. В гардеробе нет ${missing.map(category => category === 'shoes' ? 'обуви' : 'аксессуаров').join(' и ')}` : said)
  }
  function modify(id: string, change: (layer: OutfitLayer) => OutfitLayer | null) {
    const next = layers.flatMap(layer => { if (layer.garmentId !== id) return [layer]; const value = change(layer); return value ? [fitLayer(value)] : [] })
    set(next)
  }
  function forward(id: string) { const layer = layers.find(item => item.garmentId === id); if (layer) set([...layers.filter(item => item.garmentId !== id), layer]) }

  async function save() {
    if (!layers.length) { setError('Добавь на доску хотя бы одну вещь'); return }
    setSaving(true)
    const now = new Date().toISOString()
    const outfit: Outfit = { ...(request.outfit ?? { id: crypto.randomUUID(), createdAt: now, notes: '' }), name: name.trim() || 'Новый образ', layers, updatedAt: now }
    try {
      await s.saveOutfit(outfit)
      if (request.date) await s.setPlan(request.date, outfit.id)
      s.toast(request.date ? 'Образ сохранён и запланирован' : request.outfit ? 'Образ обновлён' : 'Образ сохранён в «Образы»')
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Не удалось сохранить'); setSaving(false) }
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) history.redo(); else history.undo() }
      else if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); void save() }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && selected && !(event.target instanceof HTMLInputElement)) { event.preventDefault(); toggle(selected) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  function pointerDown(event: ReactPointerEvent, layer: OutfitLayer) {
    if ((event.target as HTMLElement).closest('.w-piece-tools')) return
    const rect = board.current!.getBoundingClientRect()
    drag.current = { id: layer.garmentId, dx: (event.clientX - rect.left) / rect.width * 100 - layer.x, dy: (event.clientY - rect.top) / rect.height * 100 - layer.y, moved: false }
    setSelected(layer.garmentId)
    setDragging(layer.garmentId)
    history.begin()
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  function pointerMove(event: ReactPointerEvent) {
    const state = drag.current
    if (!state) return
    const rect = board.current!.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width * 100 - state.dx
    const y = (event.clientY - rect.top) / rect.height * 100 - state.dy
    state.moved = true
    set(layers.map(layer => layer.garmentId === state.id ? fitLayer({ ...layer, x, y }) : layer))
  }
  function pointerUp() { drag.current = null; setDragging(null); history.end() }

  const trayItems = s.garments.filter(item => tray === 'all' || item.category === tray)
  const catalog = new Map(s.garments.map(item => [item.id, item]))

  return <div className="w-modal is-open" role="dialog" aria-modal="true" aria-label="Редактор образа">
    <div className="w-dialog w-dialog--editor">
      <div className="w-dialog-h">
        <input className="w-title-in w-display" value={name} onChange={event => setName(event.target.value)} placeholder="Название образа" aria-label="Название образа" maxLength={100} />
        <div className="w-ed-tools">
          <button className="w-icon-btn" aria-label="Отменить" title="Отменить · ⌘Z" disabled={!history.canUndo} onClick={history.undo}><Icon name="undo" /></button>
          <button className="w-icon-btn" aria-label="Повторить" title="Повторить · ⇧⌘Z" disabled={!history.canRedo} onClick={history.redo}><Icon name="redo" /></button>
          <button className="w-btn w-btn-ghost w-btn-sm" onClick={() => set(arrangeLook(ids, s.garments))} disabled={!layers.length}>Разложить</button>
          <button className="w-btn w-btn-ghost w-btn-sm" onClick={complete}><span className="w-spark">✦</span>Дополнить</button>
          <button className="w-btn w-btn-primary w-btn-sm" disabled={saving} onClick={() => void save()}>{saving ? 'Сохраняю…' : 'Сохранить'}</button>
          <button className="w-icon-btn" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button>
        </div>
      </div>
      <div className="w-ed-body">
        <div className="w-ed-canvas-wrap">
          <div className="w-stage w-stage--editor" onPointerDown={event => { if (event.target === event.currentTarget) setSelected(null) }}>
            <div className="w-board w-board--edit" ref={board}>
              {layers.map((layer, index) => {
                const garment = catalog.get(layer.garmentId)
                if (!garment) return null
                return <div key={layer.garmentId} className={`w-piece w-piece--drag ${selected === layer.garmentId ? 'is-sel' : ''} ${dragging === layer.garmentId ? 'is-drag' : ''}`}
                  style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.size}%`, zIndex: index + 1 } as CSSProperties}
                  onPointerDown={event => pointerDown(event, layer)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
                  <GarmentImage garment={garment} />
                  {selected === layer.garmentId ? <div className="w-piece-tools">
                    <button onClick={() => forward(layer.garmentId)}>Вперёд</button>
                    <button disabled={layer.size >= MAX_LAYER_SIZE} onClick={() => modify(layer.garmentId, value => ({ ...value, size: value.size + 5 }))}>＋</button>
                    <button disabled={layer.size <= MIN_LAYER_SIZE} onClick={() => modify(layer.garmentId, value => ({ ...value, size: value.size - 5 }))}>－</button>
                    <button onClick={() => toggle(layer.garmentId)}>Убрать</button>
                  </div> : null}
                </div>
              })}
            </div>
            {!layers.length ? <div className="w-ed-empty"><div><p className="w-display w-display--md">Пустая доска</p><p>Выбери вещи справа или нажми «Дополнить»</p></div></div> : null}
          </div>
          <div className="w-mono w-faint">{layers.length} {plural(layers.length, 'вещь', 'вещи', 'вещей')} · перетаскивай · ⌘Z отменить · ⌘S сохранить</div>
          {error ? <p className="w-hint">{error}</p> : null}
          {request.outfit ? <div className="w-ed-foot">
            <button className="w-btn w-btn-ghost w-btn-sm" onClick={() => { void s.recordWear(request.outfit!.id, s.today); onClose() }}>Надеть сегодня</button>
            {confirmDelete ? <span className="w-confirm">Удалить образ? Прошлые выходы останутся. <button className="w-link w-link--danger" onClick={() => { void s.removeOutfit(request.outfit!.id); onClose() }}>Удалить</button> <button className="w-link" onClick={() => setConfirmDelete(false)}>Отмена</button></span>
              : <button className="w-btn w-btn-text w-btn-sm" onClick={() => setConfirmDelete(true)}><Icon name="trash" size={14} />Удалить образ</button>}
          </div> : null}
        </div>
        <div className="w-tray">
          <div className="w-tray-cats">
            <button className={tray === 'all' ? 'is-on' : ''} onClick={() => setTray('all')}>Все</button>
            {CATEGORY_ORDER.filter(category => s.garments.some(item => item.category === category)).map(category => <button key={category} className={tray === category ? 'is-on' : ''} onClick={() => setTray(category)}>{CATEGORY_LABEL[category]}</button>)}
          </div>
          <div className="w-tray-grid">{trayItems.map(item => <button key={item.id} className={`w-tray-it ${ids.includes(item.id) ? 'is-on' : ''}`} title={item.name} aria-pressed={ids.includes(item.id)} onClick={() => toggle(item.id)}><Studio garment={item} size="sm" />{ids.includes(item.id) ? <i>✓</i> : null}</button>)}</div>
        </div>
      </div>
    </div>
  </div>
}
