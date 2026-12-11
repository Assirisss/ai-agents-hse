import { useMemo, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { completeLook, daysBetween } from './looks'
import { useWardrobe } from './store'
import { categories, priorities } from './types'
import type { Category, Garment, WishlistDraft, WishlistItem } from './types'
import { CATEGORY_LABEL, CATEGORY_ORDER, GarmentImage, Icon, Studio, Swatch, plural, rub, isSafeLink } from './ui'
import { wishlistPrice, parsePrice } from './wishlistDomain'

type Segment = 'items' | 'wish' | 'stats'
type Sort = 'new' | 'forgotten' | 'worn' | 'color'

export default function ClosetView({ segment, onSegment }: { segment: Segment; onSegment: (segment: Segment) => void }) {
  const s = useWardrobe()
  const planned = s.wishlist.filter(item => item.status === 'planned')
  return <div className="w-fade">
    <div className="w-closet-bar">
      <div className="w-seg" role="tablist" aria-label="Вещи">
        {([['items', 'Мои вещи', s.garments.length], ['wish', 'Хочу купить', planned.length], ['stats', 'Аналитика', null]] as const).map(([id, label, count]) =>
          <button key={id} role="tab" aria-selected={segment === id} className={segment === id ? 'is-on' : ''} onClick={() => onSegment(id)}>{label}{count !== null ? <span className="w-mono">{count}</span> : null}</button>)}
      </div>
    </div>
    {segment === 'items' ? <Items /> : segment === 'wish' ? <Wishlist /> : <Stats />}
  </div>
}

function Items() {
  const s = useWardrobe()
  const [category, setCategory] = useState<Category | 'all'>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('new')
  const counts = useMemo(() => Object.fromEntries(CATEGORY_ORDER.map(key => [key, s.garments.filter(item => item.category === key).length])) as Record<Category, number>, [s.garments])
  const list = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('ru')
    const filtered = s.garments.filter(item => (category === 'all' || item.category === category) && (!q || `${item.name} ${item.brand} ${item.notes}`.toLocaleLowerCase('ru').includes(q)))
    const since = (item: Garment) => s.stats.get(item.id)?.sinceDays ?? Infinity
    const sorters: Record<Sort, (a: Garment, b: Garment) => number> = {
      new: (a, b) => b.createdAt.localeCompare(a.createdAt),
      forgotten: (a, b) => since(b) - since(a),
      worn: (a, b) => (s.stats.get(b.id)?.days ?? 0) - (s.stats.get(a.id)?.days ?? 0),
      color: (a, b) => a.color.localeCompare(b.color),
    }
    return [...filtered].sort(sorters[sort])
  }, [s.garments, s.stats, category, query, sort])

  function lookWith(item: Garment) {
    const { added } = completeLook([item.id], s.garments, s.week.days.find(day => day.date === s.today), s.stats)
    s.openEditor({ ids: [item.id, ...added.map(other => other.id)], name: `С вещью «${item.name}»` })
  }

  if (!s.garments.length) return <div className="w-empty"><h2 className="w-display">Здесь будут твои вещи</h2><p>Добавь фото, фон уберётся автоматически.</p><div className="w-empty-actions"><button className="w-btn w-btn-primary" onClick={() => s.openAdd()}><Icon name="upload" />Добавить вещи</button></div></div>

  return <>
    <div className="w-closet-bar">
      <label className="w-search"><Icon name="search" size={17} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Поиск: «синий», «шерсть», «COS»…" aria-label="Поиск вещей" /></label>
      <select className="w-select" value={sort} onChange={event => setSort(event.target.value as Sort)} aria-label="Сортировка">
        <option value="new">Сначала новые</option><option value="forgotten">Давно не носил</option><option value="worn">Чаще ношу</option><option value="color">По цвету</option>
      </select>
    </div>
    <div className="w-cats">
      <button className={`w-cat ${category === 'all' ? 'is-on' : ''}`} onClick={() => setCategory('all')}><span className="w-cat-ico w-cat-all">{s.garments.length}</span>Все</button>
      {CATEGORY_ORDER.filter(key => counts[key] || ['tops', 'outerwear', 'bottoms', 'shoes', 'bags', 'accessories'].includes(key)).map(key => {
        const sample = s.garments.find(item => item.category === key)
        return <button key={key} className={`w-cat ${category === key ? 'is-on' : ''}`} onClick={() => setCategory(key)}><span className="w-cat-ico">{sample ? <Studio garment={sample} size="sm" className="w-cat-studio" /> : null}</span>{CATEGORY_LABEL[key]}<span className="w-mono">{counts[key]}</span></button>
      })}
    </div>
    {list.length ? <div className="w-grid">{list.map((item, index) => {
      const stat = s.stats.get(item.id)
      const since = stat?.sinceDays ?? null
      const cost = item.priceMinor && stat?.days ? rub(item.priceMinor / stat.days) : null
      return <div key={item.id} className={`w-tile ${s.newIds.has(item.id) ? 'is-new' : ''}`} style={{ '--i': Math.min(index, 24) } as CSSProperties}>
        <button className="w-tile-hit" aria-label={`Открыть: ${item.name}`} onClick={() => s.openItem(item.id)} />
        {s.newIds.has(item.id) ? <span className="w-badge">Новое</span> : since !== null && since >= 20 ? <span className="w-badge w-badge--quiet">{since} дн. в шкафу</span> : null}
        <Studio garment={item} />
        <div className="w-tile-quick"><button onClick={() => lookWith(item)}>✦ Образ с этим</button></div>
        <div className="w-tile-meta"><div><div className="w-tile-name">{item.name}</div><div className="w-tile-brand">{item.brand || 'Бренд не указан'}</div></div><Swatch garment={item} /></div>
        <div className="w-tile-stats w-mono"><span>{stat?.days ? `${stat.days} ${plural(stat.days, 'выход', 'выхода', 'выходов')}` : 'ещё не надевал'}</span><span>{cost ? `${cost} / выход` : item.priceMinor ? rub(item.priceMinor) : '—'}</span></div>
      </div>
    })}</div> : <div className="w-empty"><p>Ничего не нашлось. Попробуй другой запрос или категорию.</p></div>}
  </>
}

const emptyWish: WishlistDraft = { name: '', category: 'outerwear', priceMinor: null, currency: 'RUB', priority: 'normal', url: '', notes: '' }

function Wishlist() {
  const s = useWardrobe()
  const [form, setForm] = useState<{ draft: WishlistDraft; price: string; previous?: WishlistItem } | null>(null)
  const [error, setError] = useState('')
  const planned = s.wishlist.filter(item => item.status === 'planned')
  const total = planned.reduce((sum, item) => sum + (item.currency === 'RUB' && item.priceMinor ? item.priceMinor : 0), 0)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!form) return
    try {
      const amount = parsePrice(form.price)
      const originalOffer = form.draft.originalOffer
      await s.saveWish({ ...form.draft, priceMinor: originalOffer ? null : amount,
        originalOffer: originalOffer && amount !== null ? { ...originalOffer, amount: amount / 100 } : undefined }, form.previous)
      setForm(null); setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Не удалось сохранить') }
  }

  return <>
    <div className="w-wish-head">
      <div><span className="w-kicker">Список желаний</span><h2 className="w-display w-display--lg">{planned.length} {plural(planned.length, 'вещь', 'вещи', 'вещей')}{total ? <span className="w-faint"> · {rub(total)}</span> : null}</h2></div>
      <div className="w-head-actions"><button className="w-btn w-btn-ghost" onClick={event => s.askAssistant(event.currentTarget, 'Чего не хватает в моём гардеробе? Предложи одну-две полезные покупки.')}><span className="w-spark">✦</span>Что купить?</button><button className="w-btn w-btn-primary" onClick={() => setForm({ draft: emptyWish, price: '' })}><Icon name="plus" />Добавить</button></div>
    </div>
    {form ? <form className="w-panel w-wish-form" onSubmit={submit}>
      <input className="w-in w-in-name" autoFocus placeholder="Что хочешь купить" value={form.draft.name} onChange={event => setForm({ ...form, draft: { ...form.draft, name: event.target.value } })} />
      <div className="w-add-fields">
        <select className="w-in" value={form.draft.category} onChange={event => setForm({ ...form, draft: { ...form.draft, category: event.target.value as Category } })}>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <input className="w-in" inputMode="decimal" placeholder={`Цена, ${form.draft.originalOffer?.currency ?? form.draft.currency}`} value={form.price} onChange={event => setForm({ ...form, price: event.target.value })} />
        <select className="w-in" value={form.draft.priority} onChange={event => setForm({ ...form, draft: { ...form.draft, priority: event.target.value as WishlistDraft['priority'] } })}>{Object.entries(priorities).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <input className="w-in w-grow" placeholder="Ссылка на магазин" value={form.draft.url} onChange={event => setForm({ ...form, draft: { ...form.draft, url: event.target.value } })} />
      </div>
      <input className="w-in" placeholder="Зачем: с чем будет сочетаться" value={form.draft.notes} onChange={event => setForm({ ...form, draft: { ...form.draft, notes: event.target.value } })} />
      {error ? <p className="w-hint">{error}</p> : null}
      <div className="w-row-end"><button type="button" className="w-btn w-btn-text" onClick={() => { setForm(null); setError('') }}>Отмена</button><button className="w-btn w-btn-primary w-btn-sm" disabled={!form.draft.name.trim()}>Сохранить</button></div>
    </form> : null}
    {planned.length ? <div className="w-wish">{planned.map((item, index) => <article key={item.id} className="w-wish-card" style={{ '--i': index } as CSSProperties}>
      {item.photo ? <div className="w-product-image"><GarmentImage garment={{ name: item.name, photo: item.photo }} /></div> : null}
      <div className="w-wish-body">
        <div className="w-wish-top"><span className="w-mono">{categories[item.category]}</span><span className={`w-prio w-prio--${item.priority === 'high' ? 'hi' : item.priority === 'normal' ? 'mid' : 'lo'}`}>{priorities[item.priority]}</span></div>
        <h3 className="w-display w-wish-name">{item.name}</h3>
        <div className="w-wish-price">{wishlistPrice(item)}{item.url && isSafeLink(item.url) ? <> · <a className="w-link" href={item.url} target="_blank" rel="noopener noreferrer">магазин ↗</a></> : null}</div>
        {item.notes ? <div className="w-wish-fit"><span className="w-spark">✦</span><span>{item.notes}</span></div> : null}
        <div className="w-wish-actions">
          <button className="w-btn w-btn-primary w-btn-sm" onClick={() => s.openAdd({ purchase: item })}>Купил</button>
          <button className="w-btn w-btn-ghost w-btn-sm" onClick={() => setForm({ draft: { ...item }, price: item.originalOffer ? String(item.originalOffer.amount) : item.priceMinor !== null ? String(item.priceMinor / 100) : '', previous: item })}>Изменить</button>
          <button className="w-btn w-btn-text w-btn-sm" onClick={() => void s.removeWish(item.id)}>Удалить</button>
        </div>
      </div>
    </article>)}</div> : !form ? <div className="w-empty"><p>Список пуст. Спроси стилиста, чего не хватает, или добавь вещь сам.</p></div> : null}
  </>
}

function Stats() {
  const s = useWardrobe()
  const month = s.wears.filter(event => daysBetween(event.date, s.today) < 30 && event.date <= s.today)
  const wornIds = new Set(month.flatMap(event => event.garments.map(item => item.id)))
  const wornShare = s.garments.length ? Math.round(wornIds.size / s.garments.length * 100) : 0
  const value = s.garments.reduce((sum, item) => sum + (item.priceMinor ?? 0), 0)
  const priced = s.garments.filter(item => item.priceMinor && (s.stats.get(item.id)?.days ?? 0) > 0)
  const avgCost = priced.length ? priced.reduce((sum, item) => sum + item.priceMinor! / s.stats.get(item.id)!.days, 0) / priced.length : null
  const most = [...s.garments].filter(item => (s.stats.get(item.id)?.days ?? 0) > 0).sort((a, b) => s.stats.get(b.id)!.days - s.stats.get(a.id)!.days).slice(0, 5)
  const least = [...s.garments].sort((a, b) => (s.stats.get(b.id)?.sinceDays ?? Infinity) - (s.stats.get(a.id)?.sinceDays ?? Infinity)).slice(0, 5)
  const byCategory = CATEGORY_ORDER.map(key => ({ key, count: s.garments.filter(item => item.category === key).length })).filter(entry => entry.count)
  const max = Math.max(1, ...byCategory.map(entry => entry.count))
  const circumference = 2 * Math.PI * 60

  return <div className="w-stats">
    <div className="w-stat w-stat--ring">
      <svg className="w-ring" viewBox="0 0 140 140"><circle className="w-ring-bg" cx="70" cy="70" r="60" /><circle className="w-ring-fg" cx="70" cy="70" r="60" strokeDasharray={`${circumference * wornShare / 100} ${circumference}`} /></svg>
      <div className="w-ring-num"><span className="w-display">{wornShare}%</span><span className="w-mono">за 30 дней</span></div>
      <div><span className="w-kicker">Носишь</span><p>{wornIds.size} из {s.garments.length} вещей были в выходах за месяц.{!s.wears.length ? ' Отмечай «Надену это» на экране «Сегодня», и здесь появится статистика.' : ''}</p></div>
    </div>
    <div className="w-stat"><span className="w-kicker">Стоимость гардероба</span><div className="w-display w-display--lg">{value ? rub(value) : '—'}</div><p>{value ? `${s.garments.filter(item => item.priceMinor).length} вещей с ценой` : 'Укажи цены в карточках вещей'}</p></div>
    <div className="w-stat"><span className="w-kicker">Цена за выход</span><div className="w-display w-display--lg">{avgCost ? rub(avgCost) : '—'}</div><p>{avgCost ? 'в среднем по вещам с ценой' : s.wears.length ? 'Нужна цена хотя бы у одной надетой вещи' : 'Появится после первых выходов'}</p></div>
    <div className="w-stat w-stat--wide"><div className="w-panel-h"><span className="w-kicker">Чаще всего</span></div>{most.length ? <MiniRow items={most} label={item => `${s.stats.get(item.id)!.days} ${plural(s.stats.get(item.id)!.days, 'выход', 'выхода', 'выходов')}`} /> : <p>Пока нет отмеченных выходов.</p>}</div>
    <div className="w-stat w-stat--wide"><div className="w-panel-h"><span className="w-kicker">Давно не носил</span><button className="w-link" onClick={event => s.askAssistant(event.currentTarget, 'Собери образ из вещей, которые я давно не носил.')}>Спросить Graphite →</button></div><MiniRow items={least} label={item => { const since = s.stats.get(item.id)?.sinceDays; return since == null ? 'не надевал' : `${since} дн.` }} /></div>
    <div className="w-stat w-stat--wide"><div className="w-panel-h"><span className="w-kicker">Состав гардероба</span></div><div className="w-bars">{byCategory.map(entry => <div key={entry.key} className="w-bar"><span>{CATEGORY_LABEL[entry.key]}</span><span className="w-bar-track"><span style={{ width: `${entry.count / max * 100}%` }} /></span><span className="w-mono">{entry.count}</span></div>)}</div></div>
  </div>
}

function MiniRow({ items, label }: { items: Garment[]; label: (item: Garment) => string }) {
  const s = useWardrobe()
  return <div className="w-mini-row">{items.map(item => <button key={item.id} className="w-mini-it" onClick={() => s.openItem(item.id)}><Studio garment={item} size="sm" /><span className="w-mini-name">{item.name}</span><span className="w-mono">{label(item)}</span></button>)}</div>
}
