import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { CoachDraft, CoachReply, CoachStep } from '../../../../shared/health-agent'
import type { HealthCapabilities, HealthState, Workout } from '../../../../shared/health'
import { aiProviderName } from '../../lib/aiProvider'
import { workspaceProfile } from '../../lib/profile'
import { chatWithCoach, healthApi } from './api'
import { FoodReview, WorkoutReview } from './AssistantReview'
import MealEditor, { type MealEditorSeed } from './MealEditor'
import WorkoutEditor from './WorkoutEditor'
import { Icon, NutritionCards } from './ui'
import { errorMessage, healthDataRecipient } from './format'

type Turn = { message: string; reply: CoachReply }
const historyKey = () => 'sport.coach.v1.' + workspaceProfile()
function loadHistory(): Turn[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(historyKey()) || '[]')
    return Array.isArray(data) ? data.slice(-20) : []
  } catch { return [] }
}

export default function AssistantPanel({ open, onClose, draftId, state, date, onSaved, onCatalogChange }: {
  open: boolean; onClose: () => void; draftId?: string; state: HealthState; date: string; onSaved: () => Promise<void>;
  onCatalogChange: (patch: Partial<Pick<HealthState, 'exercises' | 'products'>>) => void
}) {
  const [turns, setTurns] = useState(loadHistory)
  const [message, setMessage] = useState('')
  const [photo, setPhoto] = useState('')
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reviewError, setReviewError] = useState<{ id: string; message: string }>()
  const [steps, setSteps] = useState<CoachStep[]>([])
  const [capabilities, setCapabilities] = useState<HealthCapabilities | null>(null)
  const [handoff, setHandoff] = useState<CoachDraft | null>(null)
  const [workout, setWorkout] = useState<{ id: string; value: Workout } | null>(null)
  const [meal, setMeal] = useState<{ id: string; value: MealEditorSeed } | null>(null)
  const active = useRef<AbortController | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const fileVersion = useRef(0)
  const attachments = useRef(new Map<string, string>())
  const reviewedDraft = handoff?.id === draftId ? handoff : null
  const currentDraft = [...turns].reverse().find(turn => turn.reply.draft)?.reply.draft
  useEffect(() => {
    try { localStorage.setItem(historyKey(), JSON.stringify(turns)) } catch { /* Keep the conversation in memory. */ }
  }, [turns])
  useEffect(() => {
    if (!open) return
    const node = dialog.current
    const invalidatePhotoRead = () => { fileVersion.current++; setReading(false) }
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    node?.showModal()
    if (!draftId && !window.matchMedia('(pointer: coarse)').matches) input.current?.focus()
    if (draftId) return () => { node?.close(); trigger?.focus() }
    const controller = new AbortController()
    void healthApi.capabilities(controller.signal).then(setCapabilities).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)) })
    return () => { controller.abort(); active.current?.abort(); invalidatePhotoRead(); node?.close(); trigger?.focus() }
  }, [open, draftId])
  useEffect(() => {
    if (!open || !draftId) return
    const controller = new AbortController()
    void healthApi.draft(draftId, controller.signal).then(value => { if (!controller.signal.aborted) { setHandoff(value); setReviewError(undefined) } })
      .catch(cause => { if (!controller.signal.aborted) setReviewError({ id: draftId, message: errorMessage(cause) }) })
    return () => controller.abort()
  }, [draftId, open])
  useEffect(() => { if (thread.current) thread.current.scrollTop = thread.current.scrollHeight }, [open, turns, steps, handoff])

  async function attach(file?: File) {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 6 * 1024 * 1024) {
      setError('Выберите JPEG, PNG или WebP до 6 МиБ.')
      return
    }
    const version = ++fileVersion.current
    setReading(true); setError('')
    const reader = new FileReader()
    reader.onload = () => { if (version === fileVersion.current) { setPhoto(String(reader.result)); setReading(false) } }
    reader.onerror = () => { if (version === fileVersion.current) { setError('Не удалось прочитать фото.'); setReading(false) } }
    reader.readAsDataURL(file)
  }
  async function send(event: FormEvent) {
    event.preventDefault()
    if (active.current || reading || !capabilities?.ai || capabilities.monthlyRequests.used >= capabilities.monthlyRequests.limit ||
      (!photo && (!turns.length || !message.trim()))) return
    const controller = new AbortController()
    const text = message.trim()
    active.current = controller
    setBusy(true); setError(''); setSteps([])
    try {
      const history = turns.slice(-6).flatMap(turn => [
        { role: 'user' as const, content: turn.message },
        { role: 'assistant' as const, content: turn.reply.text.slice(0, 4000) },
      ])
      const reply = await chatWithCoach({ message: text, date, history, draftId: currentDraft?.id, ...(photo && { photo }) },
        controller.signal, step => setSteps(old => [...old, step]))
      if (controller.signal.aborted) return
      if (reply.status === 'unavailable') { setError(reply.text); return }
      if (reply.draft?.kind === 'meals' && photo && reply.draft.estimated) {
        attachments.current.clear()
        attachments.current.set(reply.draft.id, photo)
      }
      setTurns(old => [...old, { message: text || 'Разбери приложенное фото', reply }].slice(-20))
      if (reply.draft) setHandoff(null)
      setMessage(''); setPhoto('')
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause))
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false); setSteps([])
        if (!controller.signal.aborted) void healthApi.capabilities(controller.signal).then(setCapabilities).catch(() => undefined)
      }
    }
  }
  function reset() {
    setTurns([]); setHandoff(null); setMessage(''); setPhoto(''); setError('')
    attachments.current.clear()
    input.current?.focus()
  }
  async function saved(id: string) {
    const persisted = await healthApi.draft(id).catch(() => null)
    const mark = (value: CoachDraft | null) => value?.id === id ? { ...value, savedId: persisted?.savedId ?? id } : value
    setHandoff(mark)
    setTurns(old => old.map(turn => ({ ...turn, reply: { ...turn.reply, draft: mark(turn.reply.draft) } })))
    attachments.current.delete(id)
    setMeal(null); setWorkout(null)
    await onSaved()
  }
  function renderDraft(draft: CoachDraft) {
    return <article className="sp-card sp-coach-draft" key={draft.id}>
      <p className="sp-hint">{draft.savedId ? 'Сохранено в дневнике' : `Черновик · ${draft.date}`}</p>
      {draft.savedId ? <h3>{draft.kind === 'workouts' ? draft.workout.name : draft.food.name}</h3>
        : draft.kind === 'workouts' ? <>{draft.targetMinutes && <p className="sp-hint">Целевая длительность · {draft.targetMinutes} мин</p>}
          <WorkoutReview draft={draft.workout} date={draft.date} note="" exercises={state.exercises}
            onCatalog={exercises => onCatalogChange({ exercises })} onOpen={value => setWorkout({ id: draft.id, value })} /></>
        : <>{draft.nutrition && <NutritionCards value={draft.nutrition} />}
          <FoodReview draft={draft.food} estimated={draft.estimated} products={state.products} onCatalog={products => onCatalogChange({ products })}
            onOpen={items => setMeal({ id: draft.id, value: { date: draft.date, kind: draft.mealKind, name: draft.food.name,
              items, note: '', photo: attachments.current.get(draft.id) } })} /></>}
    </article>
  }

  const exhausted = capabilities && capabilities.monthlyRequests.used >= capabilities.monthlyRequests.limit
  const provider = aiProviderName(capabilities?.provider)
  const recipient = healthDataRecipient(capabilities?.provider)
  return <>
    <dialog ref={dialog} className="sp-coach" aria-labelledby="sp-coach-title" onCancel={event => { event.preventDefault(); onClose() }}>
      <header className="sp-coach-header"><h2 id="sp-coach-title"><Icon name="sparkles" /> {draftId ? 'Проверка черновика' : 'Разбор фото еды'}</h2><div className="sp-inline">
        {!draftId && turns.length > 0 && <button type="button" className="sp-text" disabled={busy || reading} onClick={reset}>Новое фото</button>}
        <button type="button" className="sp-close" onClick={onClose} aria-label="Закрыть">×</button>
      </div></header>
      {draftId ? <div className="sp-coach-thread">
        {reviewError?.id === draftId ? <p role="alert" className="sp-error">{reviewError.message}</p>
          : reviewedDraft ? renderDraft(reviewedDraft) : <p role="status" className="sp-hint">Загружаю черновик…</p>}
      </div> : <>
      <div className="sp-coach-thread" ref={thread} aria-label="Переписка">
        {!turns.length && <div className="sp-coach-intro"><p>Прикрепите фото еды. Если знаете состав или вес порции, укажите их в сообщении.</p></div>}
        {turns.map((turn, index) => <div className="sp-coach-turn" key={index}>
          <div className="sp-coach-user">{turn.message}</div>
          <div className="sp-coach-answer">{turn.reply.text}</div>
          {turn.reply.sources.length > 0 && <ul>{turn.reply.sources.filter(source => /^https?:\/\//i.test(source.url)).map((source, i) =>
            <li key={i}><a href={source.url} target="_blank" rel="noreferrer">{source.title}</a></li>)}</ul>}
          {turn.reply.steps.length > 0 && <details><summary>Шаги тренера</summary><ul>{turn.reply.steps.filter(step => step.tool !== 'model').map((step, i) => <li key={i}>{step.label}</li>)}</ul></details>}
          {turn.reply.draft && renderDraft(turn.reply.draft)}
        </div>)}
        {busy && <div className="sp-hint" role="status">{steps.at(-1)?.label || 'Отправляю запрос…'}</div>}
      </div>
      <form className="sp-coach-form" onSubmit={send}>
        {error && <p role="alert" className="sp-error">{error}</p>}
        {provider && <p className="sp-hint">Модель через {provider}{capabilities?.model && ' · ' + capabilities.model}</p>}
        {recipient && <p className="sp-hint" id="sp-photo-provider-note">
          При разборе фото и уточнения передаются в {recipient}.
        </p>}
        {capabilities?.ai === false && <p className="sp-hint">{capabilities.aiUnavailable?.message}</p>}
        {capabilities?.ai && exhausted && <p className="sp-hint">Месячный лимит запросов исчерпан.</p>}
        {!capabilities && <button type="button" className="sp-text" onClick={() => void healthApi.capabilities().then(value => { setCapabilities(value); setError('') }).catch(cause => setError(errorMessage(cause)))}>Проверить подключение</button>}
        {photo && <div className="sp-inline"><img className="sp-coach-thumb" src={photo} alt="Приложенное фото" /><button type="button" disabled={busy} onClick={() => setPhoto('')} className="sp-text">Убрать фото</button></div>}
        <textarea ref={input} rows={2} maxLength={4000} value={message} readOnly={busy} onChange={event => setMessage(event.target.value)}
          aria-label="Уточнение к фото" aria-describedby={recipient ? 'sp-photo-provider-note' : undefined}
          placeholder="Состав или примерный вес…" onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit() }
          }} />
        <div className="sp-coach-form-actions">
          <label className="sp-file">{reading ? 'Читаю фото…' : 'Прикрепить фото'}<input type="file" disabled={busy || reading} accept="image/jpeg,image/png,image/webp" onChange={event => {
            void attach(event.target.files?.[0]); event.target.value = ''
          }} /></label>
          {busy ? <button type="button" className="sp-secondary" onClick={() => { active.current?.abort(); setError('Запрос остановлен.') }}>Остановить</button>
            : <button className="sp-primary" disabled={reading || !capabilities?.ai || Boolean(exhausted) || (!photo && (!turns.length || !message.trim()))}>Разобрать</button>}
        </div>
      </form>
      </>}
    </dialog>
    {open && workout && <WorkoutEditor coachDraftId={workout.id} seed={{ kind: 'workouts', value: workout.value }} date={workout.value.date}
      exercises={state.exercises} onClose={() => setWorkout(null)} onSaved={() => saved(workout.id)} />}
    {open && meal && <MealEditor coachDraftId={meal.id} meal={null} seed={meal.value} date={meal.value.date}
      products={state.products} onClose={() => setMeal(null)} onSaved={() => saved(meal.id)} />}
  </>
}
