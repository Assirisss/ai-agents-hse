import { memo, type RefObject, useLayoutEffect, useRef } from 'react'
import Markdown from 'react-markdown'
import type { Briefing, OrchestratorDomain, TurnTrace } from '../../../../shared/orchestrator'
import type { WardrobeProduct } from '../../../../shared/wardrobe-agent'
import { aiProviderName } from '../../lib/aiProvider'
import type { SectionDestination } from '../../sectionRoute'
import { askLimits, insightExpired, shortStepSummary } from '../../../../shared/orchestrator-display.mjs'
import { Icon } from '../research/icons'
import type { ProgressStep } from './api'
import { domainNames } from './domains'
import Insights, { type InsightActions } from './Insights'
import type { useConversation } from './useConversation'

const starters = {
  today: ['Что у меня сегодня?', 'Найди время для тренировки на этой неделе', 'Подбери образ на завтра'],
  planning: ['Когда я свободен завтра?', 'Что у меня на этой неделе?'],
  finance: ['Покажи баланс', 'На что ушло больше всего денег в этом месяце?'],
  health: ['Покажи прогресс за месяц', 'Предложи тренировку на сегодня'],
  wardrobe: ['Подбери образ на завтра', 'Какие вещи я давно не носил?'],
  research: ['Что нового в исследованиях сна?', 'Найди источники о силовых тренировках'],
} satisfies Record<OrchestratorDomain | 'today', string[]>
const routes = { rules: 'правила', agent: 'агент', fallback: 'резервный ответ по правилам' }
const stepStatus = { running: 'В работе', ok: 'Готово', limited: 'Частичный результат', skipped: 'Пропущено', error: 'Ошибка' }
const seconds = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const answerElements = ['p', 'strong', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']

const AssistantAnswer = memo(function AssistantAnswer({ text }: { text: string }) {
  return <div className="or-answer">
    <Markdown allowedElements={answerElements} components={{ h1: 'h3', h2: 'h3' }} unwrapDisallowed>{text}</Markdown>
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
  chat, briefing, open, dialog, section, input, onInput, onAsk, onAction, onFeedback, onOpenSection, insightBusy, feedbackError, healthNotice, onClose,
}: {
  chat: ReturnType<typeof useConversation>
  briefing: Briefing | null
  dialog: RefObject<HTMLDialogElement | null>
  open: boolean
  section?: OrchestratorDomain
  input: string
  onInput: (value: string) => void
  onAsk: (value: string) => void
  onAction: InsightActions['onAction']
  onFeedback: InsightActions['onFeedback']
  insightBusy: boolean
  feedbackError: string
  healthNotice?: string
  onOpenSection: (destination: SectionDestination) => void
  onClose: () => void
}) {
  const { turns, pending, stop, reset } = chat
  const field = useRef<HTMLTextAreaElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const messages = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const lastTurn = turns.at(-1)
  const lastId = useRef(lastTurn?.id)
  useLayoutEffect(() => {
    if (!open) return
    const sheet = dialog.current!
    sheet.showModal()
    const focus = window.matchMedia('(pointer: coarse)').matches ? title : field
    focus.current?.focus({ preventScroll: true })
    return () => sheet.close()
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
    ? lastStep ? `${stepDomain(lastStep)} · ${lastStep.tool} · ${stepStatus[lastStep.status]}` : 'Graphite готовит ответ…'
    : lastTurn?.reply ? 'Ответ готов.' : lastTurn && !lastTurn.error ? 'Запрос остановлен.' : ''

  const clear = briefing?.checks.filter(check => check.status === 'clear').length ?? 0
  const checkWord = clear === 1 ? 'проверка' : clear >= 2 && clear <= 4 ? 'проверки' : 'проверок'
  return <dialog id="or-chat" ref={dialog} className="or-drawer" role="dialog" aria-modal="true" aria-labelledby="or-chat-title"
      onCancel={event => { event.preventDefault(); onClose() }} onClick={event => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose()
      }}>
    <header className="or-chat-header">
      <div>
        <h2 id="or-chat-title" ref={title} tabIndex={-1}>Агент Graphite</h2>
        <p>{section ? domainNames[section] : 'Все разделы'}</p>
      </div>
      <button type="button" className="or-link" disabled={!!pending || (!turns.length && !input)} onClick={() => {
        reset()
        onInput('')
        field.current?.focus({ preventScroll: true })
      }}>Новый разговор</button>
      <button type="button" className="or-icon-button" aria-label="Закрыть разговор" onClick={onClose}><Icon name="close"/></button>
    </header>
    <div role="status" className="or-sr-only" aria-live="polite" aria-atomic="true">{status}</div>
    <div className="or-messages" ref={messages} onScroll={event => {
      const list = event.currentTarget
      nearBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 64
    }}>
      {turns.map(turn => {
        const active = turn.id === pending?.id
        const steps = active ? pending.steps : turn.reply?.steps ?? turn.steps ?? []
        return <article className="or-turn" key={turn.id} aria-label={'Вопрос: ' + turn.question}>
          <div className="or-question"><span className="or-meta">Вы</span><p>{turn.question}</p></div>
          <div className="or-response">
            <span className="or-meta">Graphite</span>
            {steps.length > 0 && <Timeline steps={steps} active={active}/>}
            {turn.reply ? <>
              <AssistantAnswer text={turn.reply.answer}/>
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
              {turn.reply.stylistProducts?.length ? <>
                <ProductCards products={turn.reply.stylistProducts} />
                <button className="or-link" type="button" onClick={() => onOpenSection({ domain: 'wardrobe', stylistText: turn.reply!.stylistRequest ?? turn.question, stylistProducts: turn.reply!.stylistProducts })}>
                  Добавить в список желаний<Icon name="arrow" size={14}/>
                </button>
              </> : turn.reply.stylistRequest && <button className="or-link" type="button" onClick={() => onOpenSection({ domain: 'wardrobe', stylistText: turn.reply!.stylistRequest })}>
                Открыть подбор покупок в гардеробе
              </button>}
              {turn.reply.trace && <TraceDetails trace={turn.reply.trace} />}
              {turn.reply.insights.length > 0 && <Insights insights={turn.reply.insights} briefing={briefing} onAction={onAction} onFeedback={onFeedback} busy={!!pending || insightBusy}/>}
              {turn.reply.notes.map((note, i) => <p className="or-note" key={i}>{note}</p>)}
              <small className="or-route">{[routes[turn.reply.route], aiProviderName(turn.reply.trace?.coordinatorProvider), turn.reply.model].filter(Boolean).join(' · ')}</small>
            </> : turn.error ? <p className="or-error" role="alert">{turn.error}</p>
              : <p className="or-note">{active ? 'Готовлю ответ…' : 'Запрос остановлен.'}</p>}
          </div>
        </article>
      })}
      {!turns.length && <div className="or-opener">
        <h3>Чем помочь?</h3>
        <p>Задайте вопрос об этом или другом разделе. Черновики можно проверить и сохранить на месте.</p>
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
    {healthNotice && <p className="or-provider-note" id="or-chat-health-notice">{healthNotice}</p>}
    <form className="or-composer" onSubmit={event => { event.preventDefault(); onAsk(input) }}>
      <textarea rows={2} maxLength={askLimits.message} ref={field} aria-label="Сообщение Graphite" placeholder="Напишите вопрос…" value={input}
        aria-describedby={healthNotice ? 'or-chat-health-notice' : undefined}
        onChange={event => onInput(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            onAsk(input)
          }
        }}/>
      {pending ? <button type="button" className="or-stop" onClick={stop}><span aria-hidden="true">■</span> Остановить</button>
        : <button type="submit" className="or-send" aria-label="Отправить вопрос" title="Отправить вопрос" disabled={!input.trim()}><Icon name="send" size={20}/></button>}
    </form>
  </dialog>
}

const safeLink = (url: string) => /^https?:\/\//i.test(url) ? url : undefined
function productPrice(item: WardrobeProduct) {
  if (item.draft.priceMinor !== null) return new Intl.NumberFormat('ru-RU', { style: 'currency', currency: item.draft.currency, maximumFractionDigits: 0 }).format(item.draft.priceMinor / 100)
  return item.offer ? `${item.offer.amount} ${item.offer.currency}` : ''
}

/** Product cards the stylist found online: photo, price and shop. The wishlist itself is changed only in the wardrobe. */
function ProductCards({ products }: { products: WardrobeProduct[] }) {
  return <ul className="or-products" aria-label="Найденные товары">{products.map(item => {
    const link = safeLink(item.source.url) ?? safeLink(item.draft.url)
    return <li key={item.id} className="or-product">
      {/^product-[a-f0-9-]{36}$/i.test(item.imageId) && <img src={'/api/wardrobe/agent/attachments/' + encodeURIComponent(item.imageId)} alt={item.draft.name} loading="lazy" />}
      <div>
        <strong>{item.draft.name}</strong>
        <span>{[productPrice(item), item.shop].filter(Boolean).join(' · ')}</span>
        {item.reason && <p>{item.reason}</p>}
        {link && <a href={link} target="_blank" rel="noopener noreferrer nofollow">Открыть в магазине</a>}
      </div>
    </li>
  })}</ul>
}
