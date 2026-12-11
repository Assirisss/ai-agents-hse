import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { aiProviderName } from '../../lib/aiProvider'
import { fetchSecondBrain, importSecondBrain } from './data'
import { inspectChatPhoto } from './chatPhotos'
import { originalPhotoProcessor, PHOTO_ACCEPT, removePhotoBackground } from './photoProcessor'
import { useWardrobe } from './store'
import { categories, colors, seasons } from './types'
import type { Category, Garment, GarmentDraft, GarmentPhoto, WishlistItem } from './types'
import { BlobImage, Icon, plural } from './ui'

type Stage = 'upload' | 'cutout' | 'recognize' | 'ready' | 'error'
type Row = { id: string; name: string; photo?: GarmentPhoto; stage: Stage; error?: string; cutout: boolean | null; recognized: boolean | null; draft: Omit<GarmentDraft, 'category'> & { category: Category | '' } }
const STAGE_LABEL: Record<Stage, string> = { upload: 'Загружаем фото', cutout: 'Убираем фон', recognize: 'Распознаём вещь', ready: 'Готово', error: 'Ошибка' }

export default function AddDialog({ purchase, onClose }: { purchase?: WishlistItem; onClose: () => void }) {
  const s = useWardrobe()
  const [rows, setRows] = useState<Row[]>([])
  const [over, setOver] = useState(false)
  const [abilities, setAbilities] = useState<{ cutout: boolean; vision: boolean; visionProvider: string | null } | null>(null)
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const controller = useRef<AbortController | null>(null)
  const signalOf = () => controller.current?.signal ?? AbortSignal.abort()

  useEffect(() => {
    const current = new AbortController()
    controller.current = current
    const signal = current.signal
    Promise.all([
      fetch('/api/wardrobe/photos/capabilities', { signal }).then(response => response.json()).catch(() => ({ configured: false })),
      fetch('/api/wardrobe/agent/capabilities', { signal }).then(response => response.json()).catch(() => ({ vision: { configured: false } })),
    ]).then(([photos, agent]) => setAbilities({
      cutout: !!photos?.configured,
      vision: !!agent?.vision?.configured,
      visionProvider: agent?.vision?.configured ? aiProviderName(agent.vision.provider) : null,
    }))
    return () => current.abort()
  }, [])

  const patch = (id: string, change: Partial<Row> | ((row: Row) => Partial<Row>)) => setRows(current => current.map(row => row.id === id ? { ...row, ...(typeof change === 'function' ? change(row) : change) } : row))

  async function process(row: Row, file: File) {
    const signal = signalOf()
    try {
      const photo = await originalPhotoProcessor.process(file)
      patch(row.id, { photo, stage: 'cutout' })
      let final = photo
      if (abilities?.cutout) {
        try { final = await removePhotoBackground(photo.original, signal); patch(row.id, { photo: final, cutout: true }) }
        catch (cause) { if (signal.aborted) return; patch(row.id, { cutout: false, error: cause instanceof Error ? cause.message : 'Фон не убран' }) }
      } else patch(row.id, { cutout: false })
      patch(row.id, { stage: 'recognize' })
      if (abilities?.vision) {
        try {
          const result = await inspectChatPhoto({ id: crypto.randomUUID(), name: file.name, photo: final }, '', signal)
          if (result.status === 'recognized' && result.draft) {
            const draft = result.draft
            patch(row.id, current => ({ recognized: true, draft: { ...current.draft, ...draft, name: current.draft.name || draft.name, category: current.draft.category || draft.category } }))
          } else patch(row.id, { recognized: false, error: result.description })
        } catch (cause) { if (signal.aborted) return; patch(row.id, { recognized: false, error: cause instanceof Error ? cause.message : 'Не распознано' }) }
      } else patch(row.id, { recognized: false })
      patch(row.id, { stage: 'ready' })
    } catch (cause) {
      if (!signal.aborted) patch(row.id, { stage: 'error', error: cause instanceof Error ? cause.message : 'Не удалось прочитать фото' })
    }
  }

  function addFiles(files: File[]) {
    const images = files.filter(file => file.type.startsWith('image/')).slice(0, purchase ? 1 : 12)
    if (!images.length) return
    setError('')
    const fresh: Row[] = images.map(file => ({
      id: crypto.randomUUID(), name: file.name, stage: 'upload', cutout: null, recognized: null,
      draft: { name: purchase?.name ?? '', category: purchase?.category ?? '', color: 'black', season: 'all', brand: '', notes: purchase?.notes ?? '' },
    }))
    setRows(current => purchase ? fresh : [...current, ...fresh])
    // Two photos at a time keep the GPU queue and the vision model responsive.
    let next = 0
    const worker = async () => { while (next < fresh.length) { const index = next++; await process(fresh[index], images[index]) } }
    void Promise.all([worker(), worker()])
  }

  async function runImport() {
    const signal = signalOf()
    try {
      const list = await fetchSecondBrain(signal)
      setImporting({ done: 0, total: list.items.length })
      // The server copies files straight into its database; the browser fallback is for repositories without that.
      const added = s.repository.importSecondBrain
        ? await s.repository.importSecondBrain().then(report => { setImporting({ done: list.items.length, total: list.items.length }); return report.added })
        : await importSecondBrain(list.items, s.repository, s.garments, (done, total) => setImporting({ done, total }), signal)
      await s.reload()
      s.toast(added ? `Импортировано ${added} ${plural(added, 'вещь', 'вещи', 'вещей')} из SecondBrain` : 'Все вещи из SecondBrain уже в гардеробе')
      onClose()
    } catch (cause) {
      if (!signal.aborted) { setError(cause instanceof Error ? cause.message : 'Импорт не удался'); setImporting(null) }
    }
  }

  const ready = rows.filter(row => row.stage === 'ready')
  const blocked = rows.some(row => row.stage !== 'ready' && row.stage !== 'error') || ready.some(row => !row.draft.category || !row.draft.name.trim())
  async function confirm() {
    setSaving(true); setError('')
    const now = Date.now()
    const garments: Garment[] = ready.map((row, index) => ({ ...row.draft, category: row.draft.category as Category, name: row.draft.name.trim(), id: crypto.randomUUID(), photo: row.photo!, priceMinor: purchase?.priceMinor ?? null, createdAt: new Date(now + index).toISOString(), updatedAt: new Date(now + index).toISOString() }))
    try {
      if (purchase && garments[0]) { await s.purchaseWish(purchase.id, garments[0]); s.toast(`«${garments[0].name}» теперь в гардеробе`) }
      else { const added = await s.addGarments(garments); s.toast(`Добавлено ${added} ${plural(added, 'вещь', 'вещи', 'вещей')}`) }
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Не удалось сохранить'); setSaving(false) }
  }

  const steps = (row: Row) => [
    ['Фото', row.stage === 'upload' ? 'now' : 'ok'],
    ['Без фона', row.cutout === true ? 'ok' : row.stage === 'cutout' ? 'now' : row.cutout === false ? 'skip' : ''],
    ['Распознано', row.recognized === true ? 'ok' : row.stage === 'recognize' ? 'now' : row.recognized === false ? 'skip' : ''],
  ] as const

  return <div className="w-modal is-open" role="dialog" aria-modal="true" aria-label="Добавить вещи" onClick={event => { if (event.target === event.currentTarget && !rows.length) onClose() }}>
    <div className="w-dialog">
      <div className="w-dialog-h">
        <div><span className="w-kicker">{purchase ? 'Покупка' : 'Новые вещи'}</span><h2 className="w-display w-display--md">{purchase ? `Купил: ${purchase.name}` : 'Добавить в гардероб'}</h2></div>
        <button className="w-icon-btn" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button>
      </div>
      <input ref={input} type="file" accept={PHOTO_ACCEPT} multiple={!purchase} hidden onChange={event => { addFiles([...event.target.files ?? []]); event.target.value = '' }} />
      {!rows.length ? <div className={`w-add-drop ${over ? 'is-over' : ''}`} onDragOver={event => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={event => { event.preventDefault(); setOver(false); if (abilities) addFiles([...event.dataTransfer.files]) }}>
        <span className="w-add-drop-ico"><Icon name="image" size={40} /></span>
        <h3 className="w-display w-display--md">{purchase ? 'Сфотографируй покупку' : 'Перетащи фото вещей'}</h3>
        <p>{purchase ? 'Одно фото: фон уберётся, вещь сразу попадёт в гардероб.' : 'Можно сразу несколько, до 12. Фон уберётся, стилист распознает вещь, цвет и сезон.'}</p>
        <div className="w-add-drop-actions"><button className="w-btn w-btn-primary" disabled={!abilities} onClick={() => input.current?.click()}><Icon name="upload" />Выбрать фото</button></div>
        <p className="w-mono w-faint">{abilities ? `${abilities.cutout ? 'Удаление фона включено' : 'Удаление фона не подключено'} · ${abilities.vision ? 'распознавание включено' : 'распознавание не подключено'}${abilities.visionProvider ? ` (${abilities.visionProvider})` : ''}` : 'Проверяю сервисы…'}</p>
        {!purchase && s.secondBrain.configured && s.secondBrain.available ? <div className="w-import">
          <div><b>SecondBrain</b><span className="w-faint">{s.secondBrain.available} {plural(s.secondBrain.available, 'вещь', 'вещи', 'вещей')} с готовыми фото без фона</span></div>
          {importing ? <div className="w-import-bar"><span style={{ width: `${importing.total ? importing.done / importing.total * 100 : 0}%` }} /><em className="w-mono">{importing.done} / {importing.total}</em></div>
            : <button className="w-btn w-btn-ghost w-btn-sm" onClick={() => void runImport()}>Импортировать</button>}
        </div> : null}
      </div> : <div className="w-add-list">{rows.map((row, index) => {
        const busy = row.stage !== 'ready' && row.stage !== 'error'
        const set = <K extends keyof Row['draft']>(key: K, value: Row['draft'][K]) => patch(row.id, current => ({ draft: { ...current.draft, [key]: value } }))
        return <div key={row.id} className="w-add-row" style={{ '--i': index } as CSSProperties}>
          <div className="w-studio">{row.photo ? <BlobImage blob={row.photo.display} alt={row.draft.name || 'Фото вещи'} /> : null}{busy ? <span className="w-scan" /> : null}</div>
          <div className="w-add-form">
            {busy ? <div className="w-add-stage">{STAGE_LABEL[row.stage]}…</div> : row.stage === 'error' ? <div className="w-add-stage w-hint">{row.error}</div>
              : <input className="w-in w-in-name" value={row.draft.name} placeholder="Название вещи" onChange={event => set('name', event.target.value)} />}
            {row.stage === 'ready' ? <div className="w-add-fields">
              <select className={`w-in ${row.draft.category ? '' : 'is-missing'}`} value={row.draft.category} onChange={event => set('category', event.target.value as Category)}><option value="">Категория?</option>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
              <select className="w-in" value={row.draft.color} onChange={event => set('color', event.target.value as GarmentDraft['color'])}>{Object.entries(colors).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select>
              <select className="w-in" value={row.draft.season} onChange={event => set('season', event.target.value as GarmentDraft['season'])}>{Object.entries(seasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
              <input className="w-in" value={row.draft.brand} placeholder="Бренд" onChange={event => set('brand', event.target.value)} />
            </div> : null}
            <div className="w-steps">{steps(row).map(([label, state]) => <span key={label} className={state === 'ok' ? 'is-ok' : state === 'now' ? 'is-now' : state === 'skip' ? 'is-skip' : ''}>{label}</span>)}</div>
          </div>
          <button className="w-icon-btn" aria-label="Убрать" onClick={() => setRows(current => current.filter(item => item.id !== row.id))}><Icon name="close" /></button>
        </div>
      })}</div>}
      {error ? <p className="w-hint w-add-error">{error}</p> : null}
      {rows.length ? <div className="w-add-foot">
        <div className="w-faint">{rows.length} {plural(rows.length, 'фото', 'фото', 'фото')} · готово {ready.length}{ready.some(row => !row.draft.category) ? ' · выбери категорию' : ''}</div>
        <div className="w-row-end">
          {!purchase ? <button className="w-btn w-btn-text" onClick={() => input.current?.click()}><Icon name="plus" />Ещё фото</button> : null}
          <button className="w-btn w-btn-primary" disabled={blocked || !ready.length || saving} onClick={() => void confirm()}>{saving ? 'Сохраняю…' : purchase ? 'Добавить в гардероб' : `Добавить все · ${ready.length}`}</button>
        </div>
      </div> : null}
    </div>
  </div>
}
