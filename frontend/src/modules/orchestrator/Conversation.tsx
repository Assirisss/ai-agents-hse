import { memo, type RefObject, useLayoutEffect, useRef } from 'react'
import Markdown from 'react-markdown'
import type { Briefing, OrchestratorDomain, TurnTrace } from '../../../../shared/orchestrator'
import { aiProviderName } from '../../lib/aiProvider'
import type { SectionDestination } from '../../sectionRoute'
import { askLimits, insightExpired, shortStepSummary } from '../../../../shared/orchestrator-display.mjs'
import { wardrobeDisplayText } from '../../../../shared/wardrobe-display.mjs'
import { Icon } from '../research/icons'
import type { PendingChatPhoto } from '../wardrobe/chatPhotos'
import { PHOTO_ACCEPT } from '../wardrobe/photoProcessor'
import { BlobImage } from '../wardrobe/ui'
import type { ProgressStep } from './api'
import { domainNames } from './domains'
import Insights, { type InsightActions } from './Insights'
import type { useConversation } from './useConversation'
import WardrobeCards, { ChatPhoto, Sources } from './WardrobeCards'
import { safeExternalUrl } from './safeExternalUrl'

const starters = {
  today: ['Что у меня сегодня?', 'Найди время для тренировки на этой неделе', 'Подбери образ на завтра'],
  planning: ['Когда я свободен завтра?', 'Что у меня на этой неделе?'],
  finance: ['Покажи баланс', 'На что ушло больше всего денег в этом месяце?'],
  health: ['Покажи прогресс за месяц', 'Предложи тренировку на сегодня'],
  wardrobe: ['Подбери образ на завтра', 'Найди рубашку до 4 000 ₽ в моём стиле', 'Какие вещи я давно не носил?'],
  research: ['Что нового в исследованиях сна?', 'Найди источники о силовых тренировках'],
} satisfies Record<OrchestratorDomain | 'today', string[]>
const routes = { rules: 'правила', agent: 'агент', fallback: 'резервный ответ по правилам' }
const stepStatus = { running: 'В работе', ok: 'Готово', limited: 'Частичный результат', skipped: 'Пропущено', error: 'Ошибка' }
const seconds = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const answerElements = ['p', 'strong', 'em', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'blockquote', 'code', 'br']

function comparableText(text: string) { return text.replace(/[*`]/g, '').replace(/\s+/g, ' ').trim() }

const AssistantAnswer = memo(function AssistantAnswer({ text }: { text: string }) {
  return <div className="or-answer">
    <Markdown skipHtml allowedElements={answerElements} urlTransform={url => safeExternalUrl(url) ?? ''} components={{
      h1: 'h3', h2: 'h3', a: ({ href, children }) => href
        ? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <span>{children}</span>,
    }} unwrapDisallowed>{text}</Markdown>
  </div>
})

function stepDomain(step: ProgressStep) {
  return step.domain === 'orchestrator' ? 'Graphite' : domainNames[step.domain]
}

function Timeline({ steps, active }: { steps: ProgressStep[]; active: boolean }) {
  return <ol className="or-timeline" aria-label="Шаги ассистента">
    {steps.map(step => {
      const interrupted = step.status === 'running' && !active
      return <li key={step.id} data-status={interrupted ? 'interrupted' : step.status}>
        <span className="or-step-mark" aria-hidden="true">{step.status === 'ok' ? '✓' : step.status === 'error' ? '!' : ''}</span>
        <div>
          <div className="or-step-head"><strong>{stepDomain(step)}</strong><span>·</span><code>{step.tool}</code></div>
          <p>{step.status === 'running' ? step.request : shortStepSummary(step.summary || step.request)}</p>
          <small>{interrupted ? 'Прервано' : stepStatus[step.status]}
            {step.status !== 'running' && ` · ${step.durationMs < 1000 ? step.durationMs + ' мс' : seconds.format(step.durationMs / 1000) + ' с'}`}
          </small>
        </div>
      </li>
    })}
  </ol>
}

function TraceDetails({ trace }: { trace: TurnTrace }) {
  const model = [aiProviderName(trace.coordinatorProvider), trace.coordinatorModel].filter(Boolean).join(' · ')
  const usage = (data: TurnTrace['coordinator']) => {
    const value = (n: number | null) => n ?? 'нет данных'
    return `вызовы — ${value(data.modelCalls)}, токены вход / выход — ${value(data.promptTokens)} / ${value(data.completionTokens)}, USD — ${value(data.costUsd)}`
  }
  return <details className="or-evidence"><summary>Детали</summary>
    <p>Запуск {trace.runId} · {trace.durationMs} мс · {routes[trace.route]}</p>
    <p>Всего · {usage(trace.usage ?? trace.coordinator)}</p>
    <p>Координатор · {model || 'модель не указана'} · {usage(trace.coordinator)}</p>
    {trace.steps.map((step, i) => <p key={i}>{step.domain === 'orchestrator' ? 'Graphite' : domainNames[step.domain]} · {step.tool} · {stepStatus[step.status]} · {step.durationMs} мс · {step.usage ? usage(step.usage) : 'расход модели неизвестен'}</p>)}
    {trace.fallbackReason && <p>{trace.fallbackReason}</p>}
  </details>
}

export default function Conversation({
  chat, briefing, open, dialog, section, input, onInput, onAsk, onSubmit, onReset, onAction, onFeedback, onOpenSection, insightBusy,
  feedbackError, healthNotice, onClose, photos, preparing, photoError, showPhotoControl, wardrobeProvider, onAttach, onRemovePhoto,
}: {
  chat: ReturnType<typeof useConversation>
  briefing: Briefing | null
  dialog: RefObject<HTMLDialogElement | null>
  open: boolean
  section?: OrchestratorDomain
  input: string
  onInput: (value: string) => void
  onAsk: (value: string) => void
  onSubmit: () => void
  onReset: () => void
  onAction: InsightActions['onAction']
  onFeedback: InsightActions['onFeedback']
  insightBusy: boolean
  feedbackError: string
  healthNotice?: string
  onOpenSection: (destination: SectionDestination) => void
  onClose: () => void
  photos: PendingChatPhoto[]
  preparing: boolean
  photoError: string
  showPhotoControl: boolean
  wardrobeProvider: string | null
  onAttach: (files: File[]) => void
  onRemovePhoto: (id: string) => void
}) {
  const { turns, pending, stop, recordWardrobeAction } = chat
  const field = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const messages = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const lastTurn = turns.at(-1)
  const lastId = useRef(lastTurn?.id)
  useLayoutEffect(() => {
    if (!open) return
    const sheet = dialog.current!
    const narrow = window.matchMedia('(max-width: 720px)')
    function place() {
      if (sheet.open) sheet.close()
      if (narrow.matches) sheet.showModal()
      else sheet.show()
      if (narrow.matches) sheet.setAttribute('aria-modal', 'true')
      else sheet.removeAttribute('aria-modal')
      const focus = narrow.matches || window.matchMedia('(pointer: coarse)').matches ? title : field
      focus.current?.focus({ preventScroll: true })
    }
    place()
    narrow.addEventListener('change', place)
    return () => { narrow.removeEventListener('change', place); sheet.close() }
  }, [dialog, open])
  useLayoutEffect(() => {
    const list = messages.current
    if (open && list && lastTurn && (nearBottom.current || lastId.current !== lastTurn.id)) {
      list.scrollTop = list.scrollHeight
    }
    if (open) lastId.current = lastTurn?.id
  }, [open, lastTurn, pending])
  const lastStep = pending?.steps.at(-1)
  const status = pending
    ? pending.status ?? (lastStep ? `${stepDomain(lastStep)} · ${lastStep.tool} · ${stepStatus[lastStep.status]}` : 'Graphite готовит ответ…')
    : lastTurn?.reply || lastTurn?.wardrobe || lastTurn?.legacyAnswer ? 'Ответ готов.' : lastTurn && !lastTurn.error ? 'Запрос остановлен.' : ''

  const clear = briefing?.checks.filter(check => check.status === 'clear').length ?? 0
  const checkWord = clear === 1 ? 'проверка' : clear >= 2 && clear <= 4 ? 'проверки' : 'проверок'
  return <dialog id="or-chat" ref={dialog} className="or-drawer" aria-labelledby="or-chat-title"
      onCancel={event => { event.preventDefault(); onClose() }} onClick={event => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose()
      }}>
    <header className="or-chat-header">
      <span className="or-chat-emblem"><Icon name="answer" size={19}/></span>
      <div>
        <h2 id="or-chat-title" ref={title} tabIndex={-1}>Агент Graphite</h2>
        <p>{showPhotoControl ? 'Стилист гардероба' : section ? domainNames[section] : 'Все разделы'}</p>
      </div>
      <button type="button" className="or-icon-button" aria-label="Новый разговор" title="Новый разговор"
        disabled={!!pending || preparing || (!turns.length && !input && !photos.length)} onClick={() => {
        onReset()
        field.current?.focus({ preventScroll: true })
      }}><Icon name="plus"/></button>
      <button type="button" className="or-icon-button" aria-label="Закрыть разговор" onClick={onClose}><Icon name="close"/></button>
    </header>
    <div role="status" className="or-sr-only" aria-live="polite" aria-atomic="true">{status}</div>
    <div className="or-messages" ref={messages} role="log" aria-label="История разговора" aria-live="off" onScroll={event => {
      const list = event.currentTarget
      nearBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 64
    }}>
      {turns.map(turn => {
        const active = turn.id === pending?.id
        const steps = active ? pending.steps : turn.reply?.steps ?? turn.steps ?? []
        const wardrobeReply = turn.wardrobe ?? turn.reply?.stylistReply
        const actions = wardrobeReply?.actions ?? turn.reply?.stylistProducts
        const answer = turn.reply?.answer ?? (turn.wardrobe?.text ? wardrobeDisplayText(turn.wardrobe.text) : turn.legacyAnswer)
        const answerText = comparableText(answer ?? '')
        const acknowledgesCutout = /фон удал[её]н[.!]|фото без фона готово/iu.test(answerText)
        return <article className="or-turn" key={turn.id} aria-label={'Вопрос: ' + turn.question}>
          <div className="or-question"><span className="or-sr-only">Вы</span><p>{turn.question}</p>
            {!!turn.attachments?.length && <div className="or-message-photos">{turn.attachments.map(photo => <ChatPhoto key={photo.id} id={photo.id} alt={photo.name}/>)}</div>}
          </div>
          <div className="or-response">
            <span className="or-meta">Graphite</span>
            {active && <div className="or-typing"><span aria-hidden="true"><i/><i/><i/></span>{pending.status ?? (lastStep ? `${stepDomain(lastStep)} · ${stepStatus[lastStep.status]}` : 'Готовлю ответ…')}</div>}
            {answer && <AssistantAnswer text={answer}/>}
            {turn.receipts?.map(receipt => {
              const summary = wardrobeDisplayText(receipt.summary)
              const cutoutReceipt = receipt.tool === 'wardrobe_remove_background'
              const showSummary = !(cutoutReceipt && acknowledgesCutout) && !answerText.includes(comparableText(summary))
              const photoId = cutoutReceipt ? receipt.imageId : undefined
              const { garmentId } = receipt
              if (!showSummary && !photoId && !garmentId) return null
              return <div className="or-tool-receipt" key={receipt.id}>
                {showSummary && <p>{summary}</p>}
                {photoId && <ChatPhoto id={photoId} alt="Фото без фона"/>}
                {garmentId && <button className="or-link" type="button"
                  onClick={() => onOpenSection({ domain: 'wardrobe', wardrobe: { itemId: garmentId } })}>Открыть вещь<Icon name="arrow" size={14}/></button>}
              </div>
            })}
            {!!actions?.length && <WardrobeCards actions={actions} results={turn.actionResults} onApplied={recordWardrobeAction} onOpenSection={onOpenSection}/>}
            {!!wardrobeReply?.sources.length && <Sources sources={wardrobeReply.sources}/>}
            {turn.wardrobe?.warnings.map((warning, i) => <p className="or-note" key={i}>{warning}</p>)}
            {steps.length > 0 && !active && <details className="or-evidence"><summary>Что проверено</summary><Timeline steps={steps} active={false}/></details>}
            {turn.reply ? <>
              {turn.reply.financeEvidence?.map((evidence, index) => <button key={index} type="button" className="or-link"
                onClick={() => onOpenSection({ domain: 'finance', financeEvidence: evidence })}>
                {evidence.label} · операций: {evidence.count}<Icon name="arrow" size={14}/>
              </button>)}
              {turn.reply.drafts.map(draft => <div className="or-draft" key={draft.domain + draft.id}>
                <Icon name="knowledge"/>
                <div><strong>{draft.title}</strong>
                  <p>Черновик ждёт подтверждения в разделе «{domainNames[draft.domain]}».</p>
                  {draft.confirmIn && draft.confirmIn !== domainNames[draft.domain] && <small>{draft.confirmIn}</small>}
                </div>
                <button className="or-link" type="button"
                  onClick={() => onOpenSection({ domain: draft.domain, draftId: draft.id })}>Открыть черновик в разделе «{domainNames[draft.domain]}»<Icon name="arrow" size={14}/></button>
              </div>)}
              {turn.reply.trace && <TraceDetails trace={turn.reply.trace} />}
              {turn.reply.insights.length > 0 && <Insights insights={turn.reply.insights} briefing={briefing} onAction={onAction} onFeedback={onFeedback} busy={!!pending || insightBusy}/>}
              {turn.reply.notes.map((note, i) => <p className="or-note" key={i}>{note}</p>)}
              <small className="or-route">{[routes[turn.reply.route], aiProviderName(turn.reply.trace?.coordinatorProvider), turn.reply.model].filter(Boolean).join(' · ')}</small>
            </> : turn.error ? <p className="or-error" role="alert">{turn.error}</p>
              : !active && !answer && <p className="or-note">Запрос остановлен.</p>}
          </div>
        </article>
      })}
      {!turns.length && <div className="or-opener">
        <h3>Чем помочь?</h3>
        <p>{showPhotoControl
          ? 'Подберу образ или покупку. Прикрепите фото, чтобы разобрать вещь.'
          : 'Спросите о своих делах, финансах, тренировках, гардеробе или исследованиях.'}</p>
        <div className="or-starters" role="group" aria-label="Примеры вопросов">
          {starters[section ?? 'today'].map(prompt => <button key={prompt} type="button" onClick={() => onAsk(prompt)}>{prompt}</button>)}
        </div>
        {!section && briefing && (briefing.insights.length ? <>
          <h3 className="or-opener-briefing">Из сводки на сегодня</h3>
          <ul>{briefing.insights.map(insight => <li key={insight.id}>{insight.action
            ? <button className="or-link" type="button" disabled={!!pending || insightBusy || insightExpired(insight)} onClick={event => onAction(insight, event.currentTarget)}>
              {insightExpired(insight) ? 'Подсказка устарела — обновите сводку' : insight.title}<Icon name={insight.action.kind === 'ask' ? 'answer' : 'arrow'} size={14}/>
            </button> : insight.title}</li>)}</ul>
        </> : <p>Срочного нет. В норме {clear} {checkWord}.</p>)}
      </div>}
    </div>
    {feedbackError && <p className="or-error or-chat-error" role="alert">{feedbackError}</p>}
    {photoError && <p className="or-error or-chat-error" role="alert">{photoError}</p>}
    {(preparing || photos.length > 0) && <div className="or-attachment-tray">
      {photos.map(photo => <div className="or-attachment-thumb" key={photo.id}>
        <BlobImage blob={photo.photo.display} alt={photo.name} className="or-photo-preview"/>
        <button type="button" aria-label={`Убрать фото «${photo.name}»`} onClick={() => onRemovePhoto(photo.id)}><Icon name="close" size={14}/></button>
      </div>)}
      {preparing && <p role="status">Подготавливаю фото…</p>}
    </div>}
    {wardrobeProvider && <p className="or-photo-provider" id="or-photo-provider">Обработка фото · {aiProviderName(wardrobeProvider) ?? wardrobeProvider}</p>}
    {healthNotice && <p className="or-provider-note" id="or-chat-health-notice">{healthNotice}</p>}
    <form className="or-composer" onSubmit={event => { event.preventDefault(); onSubmit() }}
      onDragOver={event => { if (showPhotoControl && event.dataTransfer.types.includes('Files')) event.preventDefault() }}
      onDrop={event => { if (showPhotoControl && event.dataTransfer.files.length) { event.preventDefault(); onAttach([...event.dataTransfer.files]) } }}>
      {showPhotoControl && <>
        <input ref={fileInput} type="file" accept={PHOTO_ACCEPT} multiple hidden onChange={event => {
          onAttach([...event.target.files ?? []]); event.target.value = ''
        }}/>
        <button type="button" className="or-icon-button or-attach" aria-label="Прикрепить фото" title="Прикрепить фото"
          aria-describedby={wardrobeProvider ? 'or-photo-provider' : undefined}
          disabled={preparing || !!pending || photos.length >= 3} onClick={() => fileInput.current?.click()}><Icon name="image" size={21}/></button>
      </>}
      <textarea rows={2} maxLength={askLimits.message} ref={field} aria-label="Сообщение Graphite" placeholder="Напишите сообщение…" value={input}
        aria-describedby={healthNotice ? 'or-chat-health-notice' : undefined}
        onPaste={event => {
          const files = [...event.clipboardData.files].filter(file => file.type.startsWith('image/'))
          if (showPhotoControl && files.length) { event.preventDefault(); onAttach(files) }
        }}
        onChange={event => onInput(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            onSubmit()
          }
        }}/>
      {pending ? <button type="button" className="or-stop" onClick={stop}><span aria-hidden="true">■</span> Остановить</button>
        : <button type="submit" className="or-send" aria-label="Отправить вопрос" title="Отправить вопрос" disabled={preparing || !input.trim() && !photos.length}><Icon name="send" size={20}/></button>}
    </form>
  </dialog>
}
