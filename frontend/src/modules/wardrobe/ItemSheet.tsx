import { useState } from 'react'
import type { FormEvent } from 'react'
import { completeLook, formality, warmth } from './looks'
import { formatWearDate } from './outfitDomain'
import { useWardrobe } from './store'
import { categories, colors, seasons } from './types'
import type { Garment, GarmentDraft } from './types'
import { Board, Icon, Studio, Swatch, plural, rub } from './ui'
import { parsePrice } from './wishlistDomain'

export default function ItemSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const s = useWardrobe()
  const item = s.garments.find(garment => garment.id === id)
  return <aside className={`w-sheet ${item ? 'is-open' : ''}`} aria-hidden={!item} aria-label="Карточка вещи">
    {item ? <SheetContent key={item.id} item={item} onClose={onClose} /> : null}
  </aside>
}

function SheetContent({ item, onClose }: { item: Garment; onClose: () => void }) {
  const s = useWardrobe()
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const stat = s.stats.get(item.id)
  const looks = s.outfits.filter(outfit => outfit.layers.some(layer => layer.garmentId === item.id))

  function lookWith(garment: Garment) {
    const { added } = completeLook([garment.id], s.garments, s.week.days.find(day => day.date === s.today), s.stats)
    onClose()
    s.openEditor({ ids: [garment.id, ...added.map(other => other.id)], name: `С вещью «${garment.name}»` })
  }

  return <>
      <div className="w-sheet-top"><span className="w-kicker">{categories[item.category]}</span><button className="w-icon-btn" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button></div>
      {editing ? <EditForm item={item} onDone={() => setEditing(false)} /> : <>
        <h2 className="w-display w-display--lg">{item.name}</h2>
        <div className="w-sheet-brand">{item.brand || 'Бренд не указан'}</div>
        <Studio garment={item} size="xl" />
        <div className="w-chips"><span><Swatch garment={item} />{colors[item.color].label}</span><span>{seasons[item.season]}</span><span>{warmth(item) >= 2 ? 'Тёплая' : warmth(item) >= 1.2 ? 'Средняя' : 'Лёгкая'}</span><span>{formality(item) >= 1 ? 'Собранная' : formality(item) < 0 ? 'Повседневная' : 'Универсальная'}</span></div>
        <div className="w-kpis">
          <div><div className="w-display">{stat?.days ?? 0}</div><span>{plural(stat?.days ?? 0, 'выход', 'выхода', 'выходов')}</span></div>
          <div><div className="w-display">{stat?.lastDate ? formatWearDate(stat.lastDate).replace(/ \d{4}.*/, '') : '—'}</div><span>последний раз</span></div>
          <div><div className="w-display">{item.priceMinor ? (stat?.days ? rub(item.priceMinor / stat.days) : rub(item.priceMinor)) : '—'}</div><span>{item.priceMinor && stat?.days ? 'цена за выход' : 'цена'}</span></div>
        </div>
        {item.notes ? <p className="w-sheet-notes">{item.notes}</p> : null}
        <span className="w-kicker">В образах · {looks.length}</span>
        {looks.length ? <div className="w-sheet-looks">{looks.slice(0, 6).map(outfit => <button key={outfit.id} className="w-sheet-look" onClick={() => { onClose(); s.openEditor({ outfit }) }}><span className="w-stage"><Board layers={outfit.layers} garments={s.garments} variant="mini" animate={false} /></span>{outfit.name}</button>)}</div> : <p className="w-faint w-sheet-notes">Пока ни в одном образе.</p>}
        <div className="w-sheet-actions">
          <button className="w-btn w-btn-primary" onClick={() => lookWith(item)}><span>✦</span>Собрать образ с этим</button>
          <button className="w-btn w-btn-ghost" onClick={event => s.askAssistant(event.currentTarget, `С чем лучше носить «${item.name}»? Предложи образ из моих вещей.`)}>Спросить Graphite</button>
          <div className="w-row-split">
            <button className="w-btn w-btn-ghost w-btn-sm" onClick={() => setEditing(true)}>Изменить</button>
            {confirm ? <span className="w-confirm">Удалить вещь? История выходов сохранится. <button className="w-link w-link--danger" onClick={() => { void s.removeGarment(item.id); onClose() }}>Удалить</button> <button className="w-link" onClick={() => setConfirm(false)}>Отмена</button></span>
              : <button className="w-btn w-btn-text w-btn-sm" onClick={() => setConfirm(true)}><Icon name="trash" size={14} />Удалить</button>}
          </div>
        </div>
      </>}
    </>
}

function EditForm({ item, onDone }: { item: Garment; onDone: () => void }) {
  const s = useWardrobe()
  const [draft, setDraft] = useState<GarmentDraft>({ name: item.name, category: item.category, color: item.color, season: item.season, brand: item.brand, notes: item.notes })
  const [price, setPrice] = useState(item.priceMinor ? String(item.priceMinor / 100) : '')
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    try {
      await s.saveGarment({ ...item, ...draft, priceMinor: parsePrice(price), updatedAt: new Date().toISOString() })
      s.toast('Изменения сохранены')
      onDone()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Не удалось сохранить') }
  }
  const set = <K extends keyof GarmentDraft>(key: K, value: GarmentDraft[K]) => setDraft(current => ({ ...current, [key]: value }))
  return <form className="w-edit" onSubmit={submit}>
    <Studio garment={item} size="wide" />
    <label>Название<input className="w-in" value={draft.name} onChange={event => set('name', event.target.value)} /></label>
    <div className="w-edit-row">
      <label>Категория<select className="w-in" value={draft.category} onChange={event => set('category', event.target.value as GarmentDraft['category'])}>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>Цвет<select className="w-in" value={draft.color} onChange={event => set('color', event.target.value as GarmentDraft['color'])}>{Object.entries(colors).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select></label>
    </div>
    <div className="w-edit-row">
      <label>Сезон<select className="w-in" value={draft.season} onChange={event => set('season', event.target.value as GarmentDraft['season'])}>{Object.entries(seasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>Цена, ₽<input className="w-in" inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} placeholder="Для цены за выход" /></label>
    </div>
    <label>Бренд<input className="w-in" value={draft.brand} onChange={event => set('brand', event.target.value)} /></label>
    <label>Заметка<textarea className="w-in" rows={3} value={draft.notes} onChange={event => set('notes', event.target.value)} /></label>
    {error ? <p className="w-hint">{error}</p> : null}
    <div className="w-row-end"><button type="button" className="w-btn w-btn-text" onClick={onDone}>Отмена</button><button className="w-btn w-btn-primary w-btn-sm">Сохранить</button></div>
  </form>
}
