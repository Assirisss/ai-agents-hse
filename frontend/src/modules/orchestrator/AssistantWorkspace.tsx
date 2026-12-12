import { Activity, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Insight } from '../../../../shared/orchestrator'
import { askLimits, insightExpired } from '../../../../shared/orchestrator-display.mjs'
import Sidebar, { type SectionId } from '../../components/Sidebar'
import type { SectionDestination } from '../../sectionRoute'
import { workspaceProfile } from '../../lib/profile'
import { healthApi } from '../health/api'
import { healthDataRecipient } from '../health/format'
import { getStylistCapabilities } from '../wardrobe/agentClient'
import type { PendingChatPhoto } from '../wardrobe/chatPhotos'
import { originalPhotoProcessor } from '../wardrobe/photoProcessor'
import { Icon } from '../research/icons'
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
  const [wardrobeProvider, setWardrobeProvider] = useState<string | null>(null)
  const [photos, setPhotos] = useState<PendingChatPhoto[]>([])
  const [photoError, setPhotoError] = useState('')
  const [preparing, setPreparing] = useState(false)
  const pickingPhoto = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef<HTMLElement | null>(null)
  const submittingDraft = useRef(false)
  const chat = useConversation()
  const summary = useBriefing(0, today || open)
  const showPhotoControl = workspaceProfile() === 'default' && section === 'wardrobe'
  const { briefing, refresh } = summary
  const healthNotice = healthRecipient
    ? `Если для ответа о спорте или питании понадобится модель, Graphite передаст вопрос и нужные данные дневника в ${healthRecipient}.`
    : undefined
  const showHealthNotice = today || section === 'health' || /(?:тренир|упражн|калори|бжу|питан|спорт|рацион|съел|при[её]м пищи|дневник еды)/i.test(input)

  useEffect(() => {
    const controller = new AbortController()
    void healthApi.capabilities(controller.signal).then(capabilities => {
      if (!controller.signal.aborted) setHealthRecipient(capabilities.ai ? healthDataRecipient(capabilities.provider) : null)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!open || !showPhotoControl) return
    const controller = new AbortController()
    void getStylistCapabilities(controller.signal).then(capabilities => {
      if (!controller.signal.aborted) {
        setWardrobeProvider(capabilities.vision?.configured ? capabilities.vision.provider : null)
      }
    }).catch(() => undefined)
    return () => controller.abort()
  }, [open, showPhotoControl])

  const openAssistant = useCallback((opener?: HTMLElement, prompt?: string) => {
    if (!dialog.current?.open) {
      const focused = opener ?? document.activeElement
      restoreFocus.current = focused instanceof HTMLElement && focused !== document.body ? focused : launcher.current
    }
    if (prompt) setInput(current => current.trim() ? current : prompt)
    setOpen(true)
  }, [])
  const closeAssistant = useCallback(() => {
    dialog.current?.close()
    setOpen(false)
    const returnTo = restoreFocus.current
    if (returnTo?.getClientRects().length) returnTo.focus({ preventScroll: true })
    else launcher.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && open && dialog.current?.open && !document.querySelector('dialog:modal') &&
          !document.querySelector('.w-scrim.is-on, .w-modal')) {
        event.preventDefault()
        closeAssistant()
        return
      }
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

  function submit(text: string, opener?: HTMLElement, withPhotos = false) {
    const attached = withPhotos ? photos : []
    if (chat.pending || withPhotos && pickingPhoto.current || (!text.trim() && !attached.length) || text.length > askLimits.message) return
    openAssistant(opener)
    if (text === input) setInput('')
    if (attached.length) { setPhotos([]); setPhotoError('') }
    void chat.send(text, section, attached)
  }

  async function attach(files: File[]) {
    if (!showPhotoControl || pickingPhoto.current || chat.pending) return
    const selected = files.filter(file => file.type.startsWith('image/')).slice(0, 3 - photos.length)
    if (!selected.length) return
    pickingPhoto.current = true
    setPreparing(true)
    setPhotoError('')
    try {
      for (const file of selected) {
        try {
          const photo = await originalPhotoProcessor.process(file)
          setPhotos(previous => [...previous, { id: crypto.randomUUID(), name: file.name, photo }].slice(0, 3))
        } catch (cause) {
          setPhotoError(cause instanceof Error ? cause.message : 'Не удалось открыть фото.')
        }
      }
    } finally {
      pickingPhoto.current = false
      setPreparing(false)
    }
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
    <Sidebar active={active} onSelect={onSelect}/>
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
    <button ref={launcher} className="or-chat-launcher" type="button" aria-label={showPhotoControl ? 'Агент Graphite — стилист гардероба' : 'Агент Graphite'}
      aria-describedby="or-chat-launcher-status" aria-expanded={open} aria-controls="or-chat" aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K" onClick={event => open ? closeAssistant() : openAssistant(event.currentTarget)}>
      <Icon name={open ? 'close' : 'answer'} size={22}/>
      <span>{showPhotoControl ? 'Стилист' : 'Чат'}</span>
      {chat.pending && <i className="or-chat-launcher-dot" aria-hidden="true"/>}
    </button>
    <span className="or-sr-only" id="or-chat-launcher-status">
      {chat.pending ? 'Готовит ответ' : chat.turns.length ? 'Продолжить разговор' : 'Задать вопрос'}
    </span>
    <Conversation chat={chat} briefing={briefing} open={open} dialog={dialog} section={section}
      input={input} onInput={setInput} onAsk={text => submit(text)}
      onSubmit={() => submit(input, undefined, true)} onOpenSection={openSection} healthNotice={showHealthNotice ? healthNotice : undefined}
      photos={photos} preparing={preparing} photoError={photoError} showPhotoControl={showPhotoControl}
      wardrobeProvider={showPhotoControl ? wardrobeProvider : null}
      onAttach={attach} onRemovePhoto={id => setPhotos(previous => previous.filter(photo => photo.id !== id))}
      onReset={() => { chat.reset(); setInput(''); setPhotos([]); setPhotoError('') }}
      feedbackError={feedbackError} onAction={actOnInsight} onFeedback={feedback} insightBusy={draftBusy} onClose={closeAssistant}/>
  </div>
}
