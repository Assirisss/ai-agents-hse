import { useMemo, useState } from 'react'
import { dayNumber, longDate, weekdayShort } from './data'
import { arrangeLook, completeLook, eventTime, forgotten, keyEvent, missingCategories, paletteText, signed, suggestLooks, tempRange, weatherAdvice } from './looks'
import type { DayContext, Reason, Suggestion } from './looks'
import { combinationKey } from './outfitDomain'
import { useWardrobe } from './store'
import { Board, CATEGORY_LABEL, Icon, Studio, plural, weatherIcon } from './ui'
import type { OutfitLayer } from './types'

function greeting() {
  const hour = new Date().getHours()
  return hour < 5 ? 'Доброй ночи.' : hour < 12 ? 'Доброе утро.' : hour < 18 ? 'Добрый день.' : 'Добрый вечер.'
}

export default function TodayView() {
  const s = useWardrobe()
  const todayIndex = Math.max(0, s.week.days.findIndex(day => day.date === s.today))
  const [picked, setPicked] = useState<number | null>(null)
  const [variant, setVariant] = useState(0)
  const [skip, setSkip] = useState<Set<string>>(() => new Set())
  const dayIndex = picked ?? todayIndex
  const day: DayContext = useMemo(() => s.week.days[dayIndex] ?? { date: s.today, events: [] }, [s.week.days, dayIndex, s.today])
  // A look already worn or planned for this day stays first, so the choice does not jump after «Надену это».
  const pinned = useMemo((): Suggestion | null => {
    const wear = s.wears.find(item => item.date === day.date)
    const outfit = s.outfits.find(item => item.id === (wear?.outfitId ?? s.plans.find(plan => plan.date === day.date)?.outfitId))
    const ids = wear ? wear.garments.map(item => item.id) : outfit?.layers.map(layer => layer.garmentId)
    if (!ids?.length) return null
    const items = s.garments.filter(item => ids.includes(item.id))
    const reasons = (outfit?.notes ?? '').split('\n').map(line => line.match(/^(Событие|Погода|Цвет|Ротация|Пробел): (.+)$/)).filter(match => !!match).map(match => ({ kind: match[1] as Reason['kind'], text: match[2] }))
    return { key: combinationKey(ids.map(garmentId => ({ garmentId }))), name: outfit?.name ?? wear?.outfitName ?? 'Образ дня', vibe: paletteText(items), garmentIds: ids, reasons, fits: [] }
  }, [s.wears, s.outfits, s.plans, s.garments, day.date])
  const suggestions = useMemo(() => {
    const generated = suggestLooks(s.garments, day, s.stats, skip)
    return pinned ? [pinned, ...generated.filter(item => combinationKey(item.garmentIds.map(garmentId => ({ garmentId }))) !== pinned.key)].slice(0, 3) : generated
  }, [s.garments, day, s.stats, skip, pinned])
  const look: Suggestion | undefined = suggestions.length ? suggestions[variant % suggestions.length] : undefined
  const layers = useMemo(() => look ? arrangeLook(look.garmentIds, s.garments) : [], [look, s.garments])
  const todayCtx = s.week.days[todayIndex]
  const key = keyEvent(todayCtx?.events ?? [])
  const gaps = missingCategories(s.garments)
  const old = forgotten(s.garments, s.stats)

  function dayLook(date: string): { layers: OutfitLayer[]; status: 'worn' | 'planned' } | null {
    const wear = s.wears.find(item => item.date === date)
    if (wear) {
      const outfit = s.outfits.find(item => item.id === wear.outfitId)
      return { layers: outfit?.layers ?? arrangeLook(wear.garments.map(item => item.id), s.garments), status: 'worn' }
    }
    const plan = s.plans.find(item => item.date === date)
    const outfit = plan && s.outfits.find(item => item.id === plan.outfitId)
    return outfit ? { layers: outfit.layers, status: 'planned' } : null
  }

  if (!s.garments.length) return <EmptyWardrobe />

  const isToday = day.date === s.today
  const lookKey = look ? combinationKey(look.garmentIds.map(garmentId => ({ garmentId }))) : ''
  const done = look && (day.date <= s.today
    ? s.wears.some(item => item.date === day.date && item.combinationKey === lookKey)
    : s.plans.some(plan => plan.date === day.date && s.outfits.some(outfit => outfit.id === plan.outfitId && combinationKey(outfit.layers) === lookKey)))
  const primary = day.date < s.today ? 'Носил это' : isToday ? 'Надену это' : 'Запланировать'
  const doneLabel = day.date <= s.today ? 'Надето' : 'В планах'

  function pickDay(index: number) { setPicked(index === todayIndex ? null : index); setVariant(0) }
  function dislike() {
    if (!look) return
    setSkip(current => new Set(current).add(look.key))
    s.toast('Понял, этот вариант больше не предлагаю')
  }
  function fromForgotten() {
    const ids = old.map(entry => entry.garment).filter((item, index, list) => list.findIndex(other => other.category === item.category) === index).map(item => item.id)
    const { added } = completeLook(ids, s.garments, todayCtx, s.stats)
    s.openEditor({ ids: [...ids, ...added.map(item => item.id)], name: 'Вернуть в оборот' })
  }

  return <div className="w-fade">
    <div className="w-today-head">
      <div>
        <span className="w-kicker">{longDate(s.today)}</span>
        <h2 className="w-display w-display--xl">{greeting()}<br /><em>{key ? `Сегодня: ${key.title}.` : todayCtx?.weather ? `Сегодня ${todayCtx.weather.label.toLocaleLowerCase('ru')}, ${signed(todayCtx.weather.tMax)}°.` : 'Что наденем сегодня?'}</em></h2>
      </div>
      <div className="w-weather">
        <span className="w-weather-ico"><Icon name={weatherIcon(todayCtx?.weather?.code)} size={34} /></span>
        {todayCtx?.weather ? <div>
          <div className="w-weather-t">{tempRange(todayCtx.weather)}</div>
          <div className="w-weather-x">{todayCtx.weather.label} · ветер {todayCtx.weather.windMax} м/с{s.week.city ? ` · ${s.week.city}` : ''}</div>
        </div> : <div><div className="w-weather-t">—</div><div className="w-weather-x">{s.week.loading ? 'Загружаю прогноз…' : s.week.weatherError || 'Прогноз недоступен'}</div></div>}
        <div className="w-weather-adv">{weatherAdvice(todayCtx?.weather, s.garments)}</div>
      </div>
    </div>

    <div className="w-week" role="tablist" aria-label="Неделя">
      {s.week.days.map((item, index) => {
        const shown = dayLook(item.date)
        const ghost = !shown && index === dayIndex ? layers : null
        const status = shown?.status === 'worn' ? '✓ надето' : shown?.status === 'planned' ? 'в планах' : index === dayIndex ? 'выбираем' : item.weather ? `${signed(item.weather.tMax)}°` : ''
        return <button key={item.date} role="tab" aria-selected={index === dayIndex} className={`w-wk ${index === dayIndex ? 'is-sel' : ''} ${item.date === s.today ? 'is-today' : ''}`} onClick={() => pickDay(index)}>
          <span className={`w-wk-thumb ${ghost ? 'is-ghost' : ''}`}>{shown || ghost ? <Board layers={shown?.layers ?? ghost!} garments={s.garments} variant="mini" animate={false} /> : <span className="w-wk-plus">+</span>}</span>
          <span className="w-wk-txt"><span className="w-wk-top"><span className="w-wk-wd">{weekdayShort(item.date)}</span><span className="w-wk-d">{dayNumber(item.date)}</span></span><span className="w-wk-st">{status}</span></span>
        </button>
      })}
    </div>

    <div className="w-today-grid">
      <section className="w-hero" aria-label="Образ дня">
        <div className="w-stage w-stage--hero">
          {look ? <>
            <span className="w-hero-badge"><span className="w-spark">✦</span> {done ? (day.date <= s.today ? `Надето ${isToday ? 'сегодня' : weekdayShort(day.date)}` : `В планах на ${weekdayShort(day.date)}`) : `Подборка на ${isToday ? 'сегодня' : weekdayShort(day.date)}`} · вариант {variant % suggestions.length + 1} из {suggestions.length}</span>
            <div className="w-hero-nav">
              <button className="w-icon-btn" aria-label="Предыдущий вариант" onClick={() => setVariant(value => (value + suggestions.length - 1) % suggestions.length)}><Icon name="left" /></button>
              <button className="w-icon-btn" aria-label="Следующий вариант" onClick={() => setVariant(value => value + 1)}><Icon name="right" /></button>
            </div>
            <Board key={`${day.date}:${look.key}`} layers={layers} garments={s.garments} variant="hero" />
          </> : <div className="w-ed-empty"><div><p className="w-display w-display--md">Не из чего собрать образ</p><p className="w-faint">Нужны хотя бы верх и низ</p></div></div>}
        </div>
        {look ? <>
          <div className="w-hero-cap"><h3 className="w-display">{look.name}</h3><p>{look.vibe} · {look.garmentIds.length} {plural(look.garmentIds.length, 'вещь', 'вещи', 'вещей')} из твоего шкафа</p></div>
          <div className="w-hero-actions">
            <button className={`w-btn w-btn-primary ${done ? 'is-done' : ''}`} disabled={!!done} onClick={() => void s.wearSuggestion(look, day.date)}>{done ? <><Icon name="check" />{doneLabel}</> : primary}</button>
            <button className="w-btn w-btn-ghost" onClick={() => setVariant(value => value + 1)}>Другой вариант</button>
            <button className="w-btn w-btn-ghost" onClick={() => s.openEditor({ ids: look.garmentIds, name: look.name, date: day.date > s.today ? day.date : undefined })}>Изменить</button>
            <span className="w-grow" />
            <button className="w-icon-btn" aria-label="Сохранить в образы" title="Сохранить в образы" onClick={() => void s.likeSuggestion(look)}><Icon name="heart" /></button>
            <button className="w-icon-btn" aria-label="Не нравится" title="Не предлагать" onClick={dislike}><Icon name="close" /></button>
          </div>
        </> : null}
      </section>

      <aside className="w-day">
        <div className="w-panel">
          <div className="w-panel-h"><span className="w-kicker">{isToday ? 'Твой день' : longDate(day.date)} · из календаря</span><span className="w-mono w-faint">{day.events.length ? `${day.events.length} ${plural(day.events.length, 'событие', 'события', 'событий')}` : ''}</span></div>
          {day.events.length ? <ul className="w-events">{day.events.map((event, index) => {
            const fit = look?.fits[index]
            const isKey = keyEvent(day.events) === event && day.events.length > 1
            return <li key={`${event.eventId}:${event.start}`} className="w-ev" style={{ '--i': index } as React.CSSProperties}>
              <span className="w-ev-time w-mono">{eventTime(event)}</span>
              <div><div className="w-ev-title">{event.title}{isKey ? <span className="w-ev-key">главное</span> : null}</div>{event.location ? <div className="w-ev-place">{event.location}</div> : null}{fit ? <div className="w-ev-fit"><Icon name="check" size={14} />{fit.fit}</div> : null}</div>
            </li>
          })}</ul> : <span className="w-ev-empty">{s.week.calendarError || 'В календаре пусто, подбираю на обычный день.'}</span>}
        </div>

        {look ? <div className="w-panel">
          <div className="w-panel-h"><span className="w-kicker">Почему этот образ</span></div>
          <ul className="w-reasons">{look.reasons.map(reason => <li key={reason.kind}><span className="w-reason-k">{reason.kind}</span><span>{reason.text}</span></li>)}</ul>
        </div> : null}

        {gaps.missing.length ? <div className="w-panel w-panel--nudge">
          <div className="w-nudge-bar"><span style={{ width: `${Math.round(gaps.filled / gaps.total * 100)}%` }} /></div>
          <div><b>{gaps.missing.includes('shoes') ? 'В образах не хватает обуви' : `Не хватает: ${gaps.missing.map(category => CATEGORY_LABEL[category].toLocaleLowerCase('ru')).join(', ')}`}</b><br /><span className="w-faint">Сфотографируй пару вещей, и подборки станут полными. Заполнено {gaps.filled} из {gaps.total} категорий.</span></div>
          <button className="w-btn w-btn-ghost w-btn-sm" onClick={() => s.openAdd()}>Добавить</button>
        </div> : null}

        {old.length ? <div className="w-panel">
          <div className="w-panel-h"><span className="w-kicker">Давно не носил</span><button className="w-link" onClick={fromForgotten}>Собрать из них →</button></div>
          <div className="w-forgot">{old.map(({ garment, since }) => <button key={garment.id} className="w-forgot-it" onClick={() => s.openItem(garment.id)} title={garment.name}><Studio garment={garment} size="sm" /><span className="w-mono">{since === null ? 'не надевал' : `${since} дн.`}</span></button>)}</div>
        </div> : null}
      </aside>
    </div>
  </div>
}

function EmptyWardrobe() {
  const s = useWardrobe()
  return <div className="w-empty w-fade">
    <span className="w-kicker">Гардероб пуст</span>
    <h2 className="w-display w-display--xl">Начнём с твоих вещей</h2>
    <p>Сфотографируй одежду: фон уберётся сам, а стилист распознает вещь и категорию.<br />После этого каждый день здесь будет образ под погоду и календарь.</p>
    <div className="w-empty-actions">
      <button className="w-btn w-btn-primary" onClick={() => s.openAdd()}><Icon name="upload" />Добавить вещи</button>
      {s.secondBrain.configured && s.secondBrain.available ? <button className="w-btn w-btn-ghost" onClick={() => s.openAdd()}>Импортировать из SecondBrain · {s.secondBrain.available}</button> : null}
    </div>
  </div>
}
