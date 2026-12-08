import { useState } from 'react'
import type { CSSProperties } from 'react'
import { dayNumber, longDate, weekdayShort } from './data'
import { daysBetween, suggestLooks, uniqueLookName } from './looks'
import { combinationKey } from './outfitDomain'
import { useWardrobe } from './store'
import type { Outfit } from './types'
import { Board, Icon, plural } from './ui'

export default function LooksView() {
  const s = useWardrobe()
  const [picker, setPicker] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const wornTimes = (outfit: Outfit) => {
    const key = combinationKey(outfit.layers)
    return new Set(s.wears.filter(event => event.combinationKey === key).map(event => event.date)).size
  }
  function shownOn(date: string) {
    const wear = s.wears.find(event => event.date === date)
    const id = wear?.outfitId ?? s.plans.find(plan => plan.date === date)?.outfitId
    return { outfit: s.outfits.find(item => item.id === id), worn: !!wear }
  }

  async function planWeek() {
    setBusy(true)
    let count = 0
    try {
      const used = new Set<string>()
      const names = new Set<string>()
      // Treat every look placed earlier in the week as worn, so rotation spreads items across days.
      const last = new Map([...s.stats].map(([id, stat]) => [id, stat.lastDate]))
      const wearOn = (date: string, ids: string[]) => ids.forEach(id => last.set(id, date))
      for (const day of s.week.days) {
        const existing = shownOn(day.date).outfit
        if (existing) { names.add(existing.name); wearOn(day.date, existing.layers.map(layer => layer.garmentId)); continue }
        if (day.date < s.today) continue
        const stats = new Map([...s.stats].map(([id, stat]) => {
          const date = last.get(id) ?? null
          return [id, { ...stat, lastDate: date, sinceDays: date ? Math.max(0, daysBetween(date, day.date)) : null }]
        }))
        const look = suggestLooks(s.garments, day, stats, used, 1)[0]
        if (!look) continue
        used.add(look.key)
        wearOn(day.date, look.garmentIds)
        const outfit = await s.ensureOutfit(uniqueLookName(look.name, names), look.garmentIds, look.reasons.map(reason => `${reason.kind}: ${reason.text}`).join('\n'))
        await s.setPlan(day.date, outfit.id)
        count++
      }
      s.toast(count ? `Расписал ${count} ${plural(count, 'день', 'дня', 'дней')} под погоду и календарь` : 'Все дни недели уже распланированы')
    } catch (cause) { s.toast(cause instanceof Error ? cause.message : 'Не удалось распланировать неделю') }
    finally { setBusy(false) }
  }

  return <div className="w-fade">
    <div className="w-section-h">
      <div><span className="w-kicker">Неделя {dayNumber(s.week.days[0]?.date ?? s.today)}–{dayNumber(s.week.days[6]?.date ?? s.today)}</span><h2 className="w-display w-display--lg">Планер</h2></div>
      <button className="w-btn w-btn-ghost" disabled={busy || !s.garments.length} onClick={() => void planWeek()}><span className="w-spark">✦</span>{busy ? 'Подбираю…' : 'Распланировать неделю'}</button>
    </div>
    <div className="w-planner">{s.week.days.map(day => {
      const { outfit, worn } = shownOn(day.date)
      return <div key={day.date} className={`w-plan ${day.date === s.today ? 'is-today' : ''}`}>
        <div className="w-plan-h"><span>{weekdayShort(day.date)}</span><span className="w-mono">{dayNumber(day.date)}</span></div>
        {outfit ? <button className="w-plan-look" onClick={() => setPicker(day.date)} aria-label={`${longDate(day.date)}: ${outfit.name}`}><Board layers={outfit.layers} garments={s.garments} variant="mini" animate={false} /><span className="w-plan-name">{worn ? '✓ ' : ''}{outfit.name}</span></button>
          : <button className="w-plan-empty" onClick={() => setPicker(day.date)} disabled={day.date < s.today}><span>+</span>{day.date < s.today ? 'Прошло' : 'Запланировать'}</button>}
      </div>
    })}</div>

    <div className="w-section-h">
      <div><span className="w-kicker">{s.outfits.length} {plural(s.outfits.length, 'сохранённый', 'сохранённых', 'сохранённых')}</span><h2 className="w-display w-display--lg">Мои образы</h2></div>
      <button className="w-btn w-btn-primary" onClick={() => s.openEditor({})}>Собрать образ</button>
    </div>
    {s.outfits.length ? <div className="w-looks-grid">{s.outfits.map((outfit, index) => {
      const times = wornTimes(outfit)
      return <div key={outfit.id} className="w-look" style={{ '--i': Math.min(index, 20) } as CSSProperties}>
        <button className="w-look-hit" aria-label={`Открыть образ ${outfit.name}`} onClick={() => s.openEditor({ outfit })} />
        <div className="w-stage"><Board layers={outfit.layers} garments={s.garments} /></div>
        <div className="w-look-quick">
          <button onClick={() => void s.recordWear(outfit.id, s.today)}>Надеть сегодня</button>
        </div>
        <div className="w-look-meta">
          <h3 className="w-display w-look-name">{outfit.favorite ? <span className="w-heart">♥</span> : null}{outfit.name}</h3>
          <div className="w-look-sub"><span>{outfit.layers.length} {plural(outfit.layers.length, 'вещь', 'вещи', 'вещей')}</span><span>·</span><span>{times ? `надет ${times} ${plural(times, 'раз', 'раза', 'раз')}` : 'ещё не надевал'}</span></div>
        </div>
      </div>
    })}</div> : <div className="w-empty"><p>Сохраняй понравившиеся подборки сердечком на «Сегодня» или собери образ сам.</p></div>}

    {picker ? <PlanPicker date={picker} onClose={() => setPicker(null)} /> : null}
  </div>
}

function PlanPicker({ date, onClose }: { date: string; onClose: () => void }) {
  const s = useWardrobe()
  const current = s.plans.find(plan => plan.date === date)?.outfitId
  const day = s.week.days.find(item => item.date === date) ?? { date, events: [] }
  async function choose(id: string | null) {
    await s.setPlan(date, id)
    s.toast(id ? `Запланировано на ${longDate(date)}` : 'План снят')
    onClose()
  }
  async function auto() {
    const look = suggestLooks(s.garments, day, s.stats, new Set(), 1)[0]
    if (!look) { s.toast('Не хватает вещей для подборки'); return }
    const outfit = await s.ensureOutfit(look.name, look.garmentIds, look.reasons.map(reason => `${reason.kind}: ${reason.text}`).join('\n'))
    await choose(outfit.id)
  }
  return <div className="w-modal is-open" role="dialog" aria-modal="true" aria-label={`План на ${longDate(date)}`} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="w-dialog w-dialog--picker">
      <div className="w-dialog-h"><div><span className="w-kicker">План</span><h2 className="w-display w-display--md">{longDate(date)}</h2></div><button className="w-icon-btn" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button></div>
      <div className="w-picker-body">
        <div className="w-picker-actions">
          {date >= s.today ? <button className="w-btn w-btn-primary w-btn-sm" onClick={() => void auto()}><span className="w-spark">✦</span>Подобрать под погоду и календарь</button> : null}
          <button className="w-btn w-btn-ghost w-btn-sm" onClick={() => { onClose(); s.openEditor({ date }) }}>Собрать новый</button>
          {current ? <button className="w-btn w-btn-text w-btn-sm" onClick={() => void choose(null)}>Снять план</button> : null}
        </div>
        {s.outfits.length ? <div className="w-picker-grid">{s.outfits.map(outfit => <button key={outfit.id} className={`w-picker-it ${outfit.id === current ? 'is-on' : ''}`} onClick={() => void choose(outfit.id)}><span className="w-stage"><Board layers={outfit.layers} garments={s.garments} variant="mini" animate={false} /></span><span>{outfit.name}</span></button>)}</div> : <p className="w-faint">Сохранённых образов пока нет.</p>}
      </div>
    </div>
  </div>
}
