import { useEffect, useRef, useState } from 'react'
import type { DomainSnapshot, Insight } from '../../../../shared/orchestrator'
import type { SectionDestination } from '../../sectionRoute'
import { errorText, insightFeedback } from './api'
import { briefingDetails, insightExpired } from '../../../../shared/orchestrator-display.mjs'
import { Icon } from '../research/icons'
import { workspaceProfile } from '../../lib/profile'
import Conversation from './Conversation'
import { openInsightDraft } from './openInsightDraft'
import { Noticed } from './Insights'
import SettingsDialog from './SettingsDialog'
import { useBriefing } from './useBriefing'
import { useConversation } from './useConversation'
import './orchestrator.css'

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

export default function OrchestratorPage({ onOpenSection }: Props) {
  const { briefing, settings, loading, error, refresh } = useBriefing()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const chat = useConversation()
  const dialog = useRef<HTMLDialogElement>(null)
  const orb = useRef<HTMLButtonElement>(null)
  const actionKey = 'orchestrator.actions.v1.' + workspaceProfile()
  const [acted, setActed] = useState<string[]>(() => {
    try {
      const ids = JSON.parse(sessionStorage.getItem(actionKey) ?? '[]')
      if (Array.isArray(ids)) return ids.filter(id => typeof id === 'string')
    } catch { /* The badge still works when storage is unavailable. */ }
    return []
  })
  useEffect(() => {
    try { sessionStorage.setItem(actionKey, JSON.stringify(acted)) } catch { /* Keep actions in memory. */ }
  }, [actionKey, acted])
  const [feedbackError, setFeedbackError] = useState('')
  const submittingDraft = useRef(false)
  const [draftBusy, setDraftBusy] = useState(false)
  // Re-render at minute boundaries so a page left open across local midnight disables yesterday's actions.
  const [, tick] = useState(0)
  useEffect(() => {
    let timer: number
    const schedule = () => { timer = window.setTimeout(() => { tick(n => n + 1); schedule() }, 60000 - Date.now() % 60000) }
    schedule()
    return () => window.clearTimeout(timer)
  }, [])
  const remaining = briefing?.insights.filter(insight => insight.action && !acted.includes(insight.id + '/' + insight.fingerprint) && !insightExpired(insight)).length ?? 0

  function openChat(opener: HTMLElement | null) {
    opener?.focus({ preventScroll: true })
    setChatOpen(true)
  }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (settingsOpen || event.defaultPrevented || !(event.metaKey || event.ctrlKey) ||
        !(event.code === 'KeyK' || event.key.toLowerCase() === 'k') || !orb.current?.getClientRects().length) return
      event.preventDefault()
      if (event.repeat) return
      if (chatOpen) setChatOpen(false)
      else openChat(document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : orb.current)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chatOpen, settingsOpen])

  function openSection(destination: SectionDestination) {
    if (chatOpen) {
      dialog.current?.close()
      setChatOpen(false)
    }
    onOpenSection(destination)
  }
  async function actOnInsight(insight: Insight, opener: HTMLButtonElement) {
    const { action } = insight
    if (!action || insightExpired(insight) || !briefing?.insights.some(i => i.id === insight.id && i.fingerprint === insight.fingerprint)) return
    if (submittingDraft.current) return
    let destination: SectionDestination | undefined
    if (action.kind === 'ask') {
      if (chat.pending) return
      if (!chatOpen) openChat(opener)
      if (!await chat.send(action.prompt)) return
    } else if (action.kind === 'payment_draft' || action.kind === 'calendar_draft') {
      submittingDraft.current = true
      setDraftBusy(true)
      setFeedbackError('')
      try {
        destination = await openInsightDraft(action)
      } catch (cause) {
        setFeedbackError(errorText(cause))
        refresh()
        return
      } finally {
        submittingDraft.current = false
        setDraftBusy(false)
      }
    }
    const id = insight.id + '/' + insight.fingerprint
    setActed(previous => [...previous.filter(key => key.includes(':' + briefing.date + '/') && key !== id), id])
    if (action.kind === 'open') openSection({ domain: action.domain })
    else if (action.kind === 'review_finance') openSection({ domain: 'finance', financeEvidence: action.evidence })
    else if (destination) openSection(destination)
  }
  async function feedback(insight: Insight, action: 'dismiss' | 'snooze') {
    setFeedbackError('')
    try { await insightFeedback(insight.id, insight.fingerprint, action); refresh() }
    catch (cause) { setFeedbackError(errorText(cause)) }
  }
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
        <button type="button" className="or-button" aria-expanded={chatOpen} aria-haspopup="dialog" aria-controls="or-chat"
          onClick={event => openChat(event.currentTarget)}><Icon name="answer" size={16}/>Спросить</button>
        <button type="button" className="or-button" onClick={() => refresh()} disabled={loading} aria-label="Обновить сводку">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 4v6h-6M4 20v-6h6M4.7 8a8 8 0 0 1 13.5-3L20 8m-16 8 1.8 3A8 8 0 0 0 19.3 16"/>
          </svg>Обновить
        </button>
        <button type="button" className="or-icon-button" aria-label="Настройки сводки" title="Настройки сводки" aria-haspopup="dialog"
          onClick={event => openSettings(event.currentTarget)}><Icon name="settings"/></button>
      </div>
    </header>
    {error && <div className="or-load-error"><div role="alert"><strong>Не удалось {briefing ? 'обновить' : 'загрузить'} сводку</strong><p>{error}</p></div>
      <button className="or-button" type="button" onClick={() => refresh()}>Повторить</button></div>}
    {feedbackError && <p className="or-error" role="alert">{feedbackError}</p>}
    {briefing ? <>
      <Noticed briefing={briefing} settings={settings} onSettings={openSettings} onAction={actOnInsight} onFeedback={feedback} busy={!!chat.pending || draftBusy}/>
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
    <button type="button" className="or-orb" ref={orb} aria-label="Открыть общего ассистента"
      aria-expanded={chatOpen} aria-controls="or-chat" aria-haspopup="dialog" aria-describedby={remaining ? 'or-unhandled' : undefined}
      onClick={event => openChat(event.currentTarget)}>
      <Icon name="answer" size={18}/>Ассистент
      {remaining > 0 && <span className="or-count" aria-hidden="true">{remaining}</span>}
      <kbd>{/Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? '⌘K' : 'Ctrl+K'}</kbd>
    </button>
    {remaining > 0 && <span id="or-unhandled" className="or-sr-only">Подсказок без действия: {remaining}</span>}
    <Conversation chat={chat} briefing={briefing} open={chatOpen} dialog={dialog} onOpenSection={openSection}
      onAction={actOnInsight} onFeedback={feedback} insightBusy={draftBusy} onClose={() => setChatOpen(false)}/>
    {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} onSaved={() => {
      setSettingsOpen(false)
      refresh(true)
    }}/>}
  </div>
}
