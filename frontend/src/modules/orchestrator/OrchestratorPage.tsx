import { useEffect, useState } from 'react'
import type { DomainSnapshot } from '../../../../shared/orchestrator'
import type { SectionDestination } from '../../sectionRoute'
import { askLimits, briefingDetails } from '../../../../shared/orchestrator-display.mjs'
import { Icon } from '../research/icons'
import { Noticed, type InsightActions } from './Insights'
import SettingsDialog from './SettingsDialog'
import type { useBriefing } from './useBriefing'

type Props = { onOpenSection: (destination: SectionDestination) => void }
const dayFormat = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const badges = { empty: 'Нет записей', unavailable: 'Недоступно', error: 'Ошибка' }

function SectionCard({ snapshot, timeZone, onOpenSection }: Props & { snapshot: DomainSnapshot; timeZone: string }) {
  const { domain, title, headline, facts, status, note, asOf } = snapshot
  const visibleFacts = status === 'empty' ? briefingDetails(snapshot) : facts.filter(fact => fact.id !== 'planning.date')
  return <article className="or-card" data-domain={domain}>
    <header><h3>{title}</h3>{status !== 'ok' && <span className="or-badge" data-status={status}>{badges[status]}</span>}</header>
    <p className="or-headline">{headline}</p>
    {visibleFacts.length > 0 && <dl>{visibleFacts.map(fact => <div key={fact.id}>
      <dt>{fact.label}</dt><dd data-tone={fact.tone}>{fact.value}</dd>
    </div>)}</dl>}
    {note && <p className="or-note">{note}</p>}
    <footer>
      {asOf && <time dateTime={asOf}>Данные на {new Date(asOf).toLocaleString('ru-RU', {
        timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      })}</time>}
      <button type="button" className="or-link" aria-label={'Открыть раздел «' + title + '»'} onClick={() => onOpenSection({ domain })}>
        Открыть раздел<Icon name="arrow" size={14}/>
      </button>
    </footer>
  </article>
}

const starters = ['Что у меня сегодня?', 'На что ушло больше всего денег в этом месяце?', 'Найди время для тренировки на этой неделе']

export default function OrchestratorPage({
  onOpenSection, briefing, settings, loading, error, refresh, input, onInput, onAsk, onOpenChat,
  pending, hasConversation, onAction, onFeedback, busy, feedbackError, healthNotice,
}: Props & ReturnType<typeof useBriefing> & InsightActions & {
  input: string
  onInput: (value: string) => void
  onAsk: (value: string, opener?: HTMLElement) => void
  onOpenChat: (opener: HTMLElement) => void
  pending: boolean
  hasConversation: boolean
  feedbackError: string
  healthNotice?: string
}) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Re-render at minute boundaries so a page left open across local midnight disables yesterday's actions.
  const [, tick] = useState(0)
  useEffect(() => {
    let timer: number
    const schedule = () => { timer = window.setTimeout(() => { tick(n => n + 1); schedule() }, 60000 - Date.now() % 60000) }
    schedule()
    return () => window.clearTimeout(timer)
  }, [])
  function openSettings(opener: HTMLButtonElement) {
    opener.focus({ preventScroll: true })
    setSettingsOpen(true)
  }
  return <div className="or-page">
    <header className="or-header">
      <div>
        {briefing && <time className="or-date" dateTime={briefing.date}>{dayFormat.format(new Date(briefing.date + 'T00:00:00Z'))}</time>}
        <h1>{briefing?.greeting || 'Сегодня'}</h1>
      </div>
      <div className="or-controls">
        <button type="button" className="or-button" onClick={() => refresh()} disabled={loading} aria-label="Обновить сводку">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 4v6h-6M4 20v-6h6M4.7 8a8 8 0 0 1 13.5-3L20 8m-16 8 1.8 3A8 8 0 0 0 19.3 16"/>
          </svg>Обновить
        </button>
        <button type="button" className="or-icon-button" aria-label="Настройки сводки" title="Настройки сводки" aria-haspopup="dialog"
          onClick={event => openSettings(event.currentTarget)}><Icon name="settings"/></button>
      </div>
    </header>
    <section className="or-first" aria-labelledby="or-first-title">
      <div className="or-first-heading">
        <h2 id="or-first-title"><Icon name="answer" size={22}/>Спросите Graphite</h2>
        {hasConversation && <button className="or-link" type="button" aria-haspopup="dialog"
          onClick={event => onOpenChat(event.currentTarget)}>Продолжить разговор<Icon name="arrow" size={14}/></button>}
      </div>
      <form className="or-composer or-first-composer" onSubmit={event => {
        event.preventDefault()
        onAsk(input)
      }}>
        <textarea rows={1} aria-label="Первый вопрос Graphite" value={input} maxLength={askLimits.message}
          aria-describedby={healthNotice ? 'or-first-health-notice' : undefined}
          readOnly={pending} placeholder="Задайте вопрос…"
          onChange={event => onInput(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }}/>
        <button type="submit" className="or-send" aria-label="Спросить Graphite" disabled={pending || !input.trim()}>
          <Icon name="send" size={20}/>
        </button>
      </form>
      {healthNotice && <p className="or-provider-note" id="or-first-health-notice">{healthNotice}</p>}
      <div className="or-starters" role="group" aria-label="С чего начать">
        {starters.map(prompt => <button key={prompt} type="button" disabled={pending} onClick={event => onAsk(prompt, event.currentTarget)}>{prompt}</button>)}
      </div>
    </section>
    {error && <div className="or-load-error"><div role="alert"><strong>Не удалось {briefing ? 'обновить' : 'загрузить'} сводку</strong><p>{error}</p></div>
      <button className="or-button" type="button" onClick={() => refresh()}>Повторить</button></div>}
    {feedbackError && <p className="or-error" role="alert">{feedbackError}</p>}
    {briefing ? <>
      <Noticed briefing={briefing} settings={settings} onSettings={openSettings} onAction={onAction} onFeedback={onFeedback} busy={busy}/>
      <section aria-labelledby="or-sections-title">
        <h2 id="or-sections-title">Обзор разделов</h2>
        {briefing.sections.length ? <div className="or-grid">{briefing.sections.map(snapshot =>
          <SectionCard key={snapshot.domain} snapshot={snapshot} timeZone={briefing.timeZone} onOpenSection={onOpenSection}/>
        )}</div> : <p className="or-note">Выберите разделы в настройках сводки.</p>}
      </section>
    </> : loading && <div className="or-skeleton" role="status">
      <span className="or-sr-only">Загрузка сводки…</span>
      <div className="or-skeleton-strip" aria-hidden="true"/>
      <div className="or-grid" aria-hidden="true">{[0, 1, 2].map(i => <div key={i} className="or-card"><i/><i/><i/></div>)}</div>
    </div>}
    {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} onSaved={() => {
      setSettingsOpen(false)
      refresh(true)
    }}/>}
  </div>
}
