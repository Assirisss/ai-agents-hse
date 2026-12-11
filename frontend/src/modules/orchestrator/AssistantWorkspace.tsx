import { Activity, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Insight } from '../../../../shared/orchestrator'
import { askLimits, insightExpired } from '../../../../shared/orchestrator-display.mjs'
import Sidebar, { type SectionId } from '../../components/Sidebar'
import type { SectionDestination } from '../../sectionRoute'
import { healthApi } from '../health/api'
import { healthDataRecipient } from '../health/format'
import { errorText, insightFeedback } from './api'
import { AssistantContext } from './assistantContext'
import Conversation from './Conversation'
import { openInsightDraft } from './openInsightDraft'
import OrchestratorPage from './OrchestratorPage'
import { useBriefing } from './useBriefing'
import { useConversation } from './useConversation'
import './orchestrator.css'

type Props = {
  active: SectionId
  onSelect: (section: SectionId) => void
  onOpenSection: (destination: SectionDestination) => void
  children: ReactNode
}

export default function AssistantWorkspace({ active, onSelect, onOpenSection, children }: Props) {
  const today = active === 'assistant'
  const section = today ? undefined : active === 'trends' ? 'research' : active
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [feedbackError, setFeedbackError] = useState('')
  const [draftBusy, setDraftBusy] = useState(false)
  const [healthRecipient, setHealthRecipient] = useState<string | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const submittingDraft = useRef(false)
  const chat = useConversation()
  const summary = useBriefing(0, today || open)
  const { briefing, refresh } = summary
  const healthNotice = healthRecipient
    ? `Если для ответа о спорте или питании понадобится модель, Graphite передаст вопрос и нужные данные дневника в ${healthRecipient}.`
    : undefined

  useEffect(() => {
    const controller = new AbortController()
    void healthApi.capabilities(controller.signal).then(capabilities => {
      if (!controller.signal.aborted) setHealthRecipient(capabilities.ai ? healthDataRecipient(capabilities.provider) : null)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [])

  const openAssistant = useCallback((opener?: HTMLElement, prompt?: string) => {
    if (!dialog.current?.open && opener?.getClientRects().length) opener.focus({ preventScroll: true })
    if (prompt) setInput(current => current.trim() ? current : prompt)
    setOpen(true)
  }, [])
  const closeAssistant = useCallback(() => {
    dialog.current?.close()
    setOpen(false)
  }, [])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) ||
        !(event.code === 'KeyK' || event.key.toLowerCase() === 'k') ||
        (!open && document.querySelector('dialog[open]'))) return
      event.preventDefault()
      if (event.repeat) return
      if (open) closeAssistant()
      else openAssistant()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, openAssistant, closeAssistant])

  function openSection(destination: SectionDestination) {
    if (open) closeAssistant()
    onOpenSection(destination)
  }

  function submit(text: string, opener?: HTMLElement) {
    if (chat.pending || !text.trim() || text.length > askLimits.message) return
    openAssistant(opener)
    if (text === input) setInput('')
    void chat.send(text, section)
  }

  async function actOnInsight(insight: Insight, opener: HTMLButtonElement) {
    const { action } = insight
    if (!action || insightExpired(insight) || !briefing?.insights.some(i => i.id === insight.id && i.fingerprint === insight.fingerprint)) return
    if (submittingDraft.current) return
    if (action.kind === 'ask') {
      if (chat.pending) return
      openAssistant(opener)
      void chat.send(action.prompt)
    } else if (action.kind === 'open') {
      openSection({ domain: action.domain })
    } else if (action.kind === 'review_finance') {
      openSection({ domain: 'finance', financeEvidence: action.evidence })
    } else if (action.kind === 'payment_draft' || action.kind === 'calendar_draft') {
      submittingDraft.current = true
      setDraftBusy(true)
      setFeedbackError('')
      try {
        const destination = await openInsightDraft(action)
        if (destination) openSection(destination)
      } catch (cause) {
        setFeedbackError(errorText(cause))
        refresh()
      } finally {
        submittingDraft.current = false
        setDraftBusy(false)
      }
    }
  }

  async function feedback(insight: Insight, action: 'dismiss' | 'snooze') {
    setFeedbackError('')
    try { await insightFeedback(insight.id, insight.fingerprint, action); refresh() }
    catch (cause) { setFeedbackError(errorText(cause)) }
  }

  return <div className="layout" data-section={active}>
    <a className="skip-link" href="#main-content">К содержимому</a>
    <Sidebar active={active} onSelect={onSelect} onAsk={openAssistant}
      chatOpen={open} pending={!!chat.pending} hasConversation={chat.turns.length > 0}/>
    <AssistantContext.Provider value={openAssistant}>
      <main className="content" id="main-content" tabIndex={-1}>
        <Activity mode={today ? 'visible' : 'hidden'}>
          <div className="screen">
            <OrchestratorPage {...summary} input={input} onInput={setInput} onAsk={submit}
              onOpenSection={openSection} onAction={actOnInsight} onFeedback={feedback} feedbackError={feedbackError}
              busy={!!chat.pending || draftBusy} pending={!!chat.pending} onOpenChat={openAssistant}
              hasConversation={chat.turns.length > 0} healthNotice={healthNotice}/>
          </div>
        </Activity>
        {children}
      </main>
    </AssistantContext.Provider>
    <Conversation chat={chat} briefing={briefing} open={open} dialog={dialog} section={section}
      input={input} onInput={setInput} onAsk={submit} onOpenSection={openSection} healthNotice={healthNotice}
      feedbackError={feedbackError} onAction={actOnInsight} onFeedback={feedback} insightBusy={draftBusy} onClose={closeAssistant}/>
  </div>
}
