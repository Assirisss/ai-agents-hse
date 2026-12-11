import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ResearchDepth, ResearchHistoryItem, ResearchMode, ResearchProgressEvent, ResearchRequest, ResearchResult, SourceSelection } from '../../../../shared/research'
import type { TrendProfile } from '../../../../shared/trends'
import { aiProviderName } from '../../lib/aiProvider'
import { availableSource, cacheHistory, deleteResult, errorMessage, history, HttpError, interestProfile, snapshot, streamResearch, resultPath, type Capabilities } from './api'
import { Composer, QuestionInput, SendButton, SettingsDrawer } from './Composer'
import { RequestError } from './Controls'
import { Icon, type IconName } from './icons'
import HistoryDrawer from './HistoryDrawer'
import { loadSettings, storeSettings, type Settings } from './settings'
import { dateLabel, sourceNames, domainNames } from './labels'
import { Drawer } from './Overlays'
import KnowledgePanel from './KnowledgePanel'
import ResearchReport from './ResearchReport'
import { useResource } from './useResource'
import './research.css'

type Turn = { query: ResearchRequest; parent?: string; repeatId?: string; result?: ResearchResult; error?: string }
// The server picks answer or trends from the wording, so examples show both kinds.
const examples = ['Что нового в науке о сне?', 'Как менялись мои расходы?', 'Что в моих документах о проектах?']
const exampleIcons: IconName[] = ['papers', 'trends', 'knowledge']

const dayLabel = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })

function Welcome() {
  const [now] = useState(() => new Date())
  const hour = now.getHours()
  const greeting = hour < 5 ? 'Доброй ночи.' : hour < 12 ? 'Доброе утро.' : hour < 18 ? 'Добрый день.' : 'Добрый вечер.'
  return <div className="rs-hero">
    <p className="rs-eyebrow">{dayLabel.format(now)}</p>
    <h2>{greeting}<em>Что исследуем сегодня?</em></h2>
  </div>
}

function updateSteps(steps: ResearchProgressEvent[], event: ResearchProgressEvent) {
  const pending = event.status === 'started' ? -1 : steps.findIndex(s => s.status === 'started' && s.tool === event.tool && s.label === event.label)
  return pending < 0 ? [...steps, event] : steps.map((s, i) => i === pending ? event : s)
}

function Progress({ stop, steps }: { stop: () => void; steps: ResearchProgressEvent[] }) {
  const states = { started: 'В процессе', done: 'Готово', failed: 'Ошибка' }
  return <div className="rs-progress"><div className="rs-row"><Icon name="compass"/><strong>Идёт исследование</strong>
    <button className="rs-stop" onClick={stop}>Остановить</button></div>
    <ol aria-live="polite">{steps.map((s, i) => <li key={i} data-state={s.status} className={s.status === 'started' ? 'is-current' : s.status === 'failed' ? 'is-failed' : ''}>
      <span aria-hidden="true">{{ started: '●', done: '✓', failed: '×' }[s.status]}</span>{s.label}<small>{states[s.status]}</small></li>)}</ol>
  </div>
}

export default function ResearchPage() {
  const capabilities = useResource<Capabilities>('/capabilities')
  const [profile, setProfile] = useState<TrendProfile>()
  const [profileError, setProfileError] = useState('')
  const [recent, setRecent] = useState<ResearchHistoryItem[]>([])
  const [historyError, setHistoryError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const recentRef = useRef(recent)
  const revision = useRef(0)
  const [depth, setDepth] = useState<ResearchDepth>('standard')
  const [selected, setSelected] = useState<SourceSelection[]>(['knowledge', 'web'])
  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [sheet, setSheet] = useState<'documents' | 'settings' | 'history'>()
  const [question, setQuestion] = useState('')
  const [chooseSources, setChooseSources] = useState(false)
  const [draftMode, setDraftMode] = useState<ResearchMode>()
  const [notice, setNotice] = useState('')
  const [steps, setSteps] = useState<ResearchProgressEvent[]>([])
  const [next, setNext] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const latest = useRef<HTMLDivElement>(null)
  const sources = selected.filter(id => availableSource(id, capabilities.data))
  const provider = aiProviderName(capabilities.data?.planner)
  const lastTurn = turns.findLast(t => t.result)
  const lastResult = lastTurn?.result
  const followPrivacy = Boolean(lastTurn?.query.allowPrivateToModel && settings.allowPrivateToModel)
  const thread = turns.length > 0
  function applySettings(value: Settings) { setSettings(value); storeSettings(value) }

  useEffect(() => {
    const abort = new AbortController()
    interestProfile(abort.signal).then(value => {
      if (!abort.signal.aborted) { setProfile(value); setProfileError('') }
    }).catch(cause => { if (!abort.signal.aborted) setProfileError(errorMessage(cause)) })
    // Activity hides this section while preserving its state and the active POST.
    return () => abort.abort()
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    const version = revision.current
    history(abort.signal).then(items => {
      if (abort.signal.aborted) return
      if (version !== revision.current) {
        setRefresh(i => i + 1)
      } else {
        const sorted = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        recentRef.current = sorted
        setRecent(sorted)
        cacheHistory(sorted)
        setHistoryError('')
      }
    }).catch(cause => { if (!abort.signal.aborted) setHistoryError(errorMessage(cause)) })
    return () => abort.abort()
  }, [refresh])
  useLayoutEffect(() => {
    if (turns.length) latest.current?.scrollIntoView({ block: 'start' })
  }, [turns.length])

  function changeRecent(id: string, item?: ResearchHistoryItem) {
    revision.current++
    const rest = recentRef.current.filter(r => r.researchId !== id)
    const items = item ? [item, ...rest] : rest
    recentRef.current = items
    setRecent(items)
    cacheHistory(items)
  }
  function reset(focusInput = true) {
    controller.current?.abort()
    controller.current = null
    setBusy(false); setError(''); setNotice(''); setChooseSources(false); setDraftMode(undefined); setTurns([]); setQuestion(''); setNext('')
    if (focusInput) requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
  }
  /** Without a mode the server reads it from the question; a follow-up keeps the mode of the study it continues. */
  function query(text: string, mode = draftMode): ResearchRequest {
    return { question: text.trim(), ...(mode && { mode }), sources, depth, domain: settings.domain, output: settings.output,
      remember: settings.remember, saveToKnowledge: settings.saveToKnowledge, allowPrivateToModel: settings.allowPrivateToModel, ...(mode !== 'answer' && { windowDays: settings.windowDays }) }
  }
  async function run(turn: Turn, replaceLast = false) {
    if (controller.current || !turn.query.question || (!turn.parent && !turn.repeatId && !turn.query.sources?.length)) return
    const abort = new AbortController()
    controller.current = abort
    setError(''); setNotice(''); setSteps([]); setBusy(true); setNext('')
    const pending: Turn = { query: turn.query, parent: turn.parent, repeatId: turn.repeatId }
    setTurns(old => [...(replaceLast ? old.slice(0, -1) : old), pending])
    try {
      const path = turn.repeatId ? resultPath(turn.repeatId) + '/repeat' : turn.parent ? resultPath(turn.parent) + '/followup' : ''
      const payload = turn.repeatId ? {} : turn.parent ? { question: turn.query.question, allowPrivateToModel: turn.query.allowPrivateToModel, sources: turn.query.sources } : turn.query
      const result = await streamResearch(path, payload, abort.signal, event => {
        if (!abort.signal.aborted) setSteps(previous => updateSteps(previous, event))
      })
      if (abort.signal.aborted) return
      if (turn.query.remember !== false) changeRecent(result.researchId, result)
      setTurns(old => old.map(t => t === pending ? { ...pending, result } : t))
    } catch (cause) {
      if (controller.current === abort) setTurns(old => old.map(t => t === pending
        ? { ...t, error: abort.signal.aborted ? 'Исследование остановлено.' : errorMessage(cause) } : t))
    } finally {
      if (controller.current === abort) { controller.current = null; setBusy(false) }
    }
  }
  async function openItem(item: ResearchHistoryItem) {
    if (controller.current) return
    const abort = new AbortController()
    controller.current = abort
    setBusy(true); setError('')
    try {
      const conversation: Turn[] = []
      const seen = new Set<string>()
      let id: string | undefined = item.researchId
      while (id && !seen.has(id)) {
        seen.add(id)
        try {
          const entry = await snapshot(id, abort.signal)
          const result: ResearchResult = entry.result
          conversation.unshift({ query: entry.request ?? { question: result.question, mode: result.mode }, result, parent: result.parentResearchId })
          id = result.parentResearchId
        } catch (cause) {
          if (conversation.length && cause instanceof HttpError && cause.status === 404) break
          throw cause
        }
      }
      if (!abort.signal.aborted) { setTurns(conversation); setSheet(undefined); setNotice(''); setNext('') }
    } catch (cause) { if (!abort.signal.aborted) setError(errorMessage(cause)) }
    finally { if (controller.current === abort) { controller.current = null; setBusy(false) } }
  }
  async function remove(id: string) {
    if (busy || !window.confirm('Удалить это исследование из истории?')) return
    setBusy(true); setDeleting(true); setError('')
    try {
      setNotice(await deleteResult(id))
      changeRecent(id)
      setTurns(old => old.filter(t => t.result?.researchId !== id).map(t => t.parent === id ? { ...t, parent: undefined } : t))
      setNext('')
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setDeleting(false); setBusy(false) }
  }
  function documents(pick = false) {
    flushSync(() => setSheet('documents'))
    if (pick) fileInput.current?.click()
  }
  function submitFollowup() {
    if (lastResult && next.trim() && !busy) void run({ parent: lastResult.researchId, query: { ...lastTurn?.query, question: next.trim(), mode: lastResult.mode, allowPrivateToModel: followPrivacy } })
  }
  function refine(turn: Turn) {
    const original = turn.query
    if (!original.sources) return
    reset(original.depth !== 'deep')
    setChooseSources(original.depth === 'deep')
    setQuestion(original.question)
    setDraftMode(original.mode)
    setSelected(original.sources)
    setDepth(original.depth === 'quick' ? 'standard' : 'deep')
    setSettings({ domain: original.domain ?? 'all', output: original.output ?? 'brief', windowDays: original.windowDays ?? 7,
      remember: original.remember ?? true, saveToKnowledge: original.saveToKnowledge ?? 'auto',
      allowPrivateToModel: Boolean(original.allowPrivateToModel && settings.allowPrivateToModel) })
  }
  // Profile interests become trend questions; the wording routes them to the trends pipeline.
  const suggestions = [...examples.map((text, i) => ({ text, icon: exampleIcons[i] })),
    ...(profile?.interests ?? []).slice(0, 2).map(interest => ({ text: 'Тренды: ' + interest, icon: 'trends' as IconName }))]
  return <div className={'rs-page' + (thread ? ' rs-thread' : '')}>
    <header className="rs-top"><div className="rs-name"><h1>Исследование</h1></div>
      <div className="rs-row"><button className="rs-top-button" onClick={() => documents()}><Icon name="library"/>Мои документы</button>
        <button className="rs-top-button rs-new-study" disabled={busy || deleting} onClick={() => reset()}><Icon name="plus"/>Новое исследование</button></div></header>
    {notice && <p className="rs-notice" role="status">{notice}</p>}
    {!thread ? <div className="rs-home">
      <Welcome/>
      <Composer chooseSources={chooseSources} text={question} changeText={setQuestion} inputRef={inputRef} submit={() => { if (!busy) void run({ query: query(question) }) }}
        depth={depth} changeDepth={setDepth} sources={sources} capabilities={capabilities.data}
        toggle={id => setSelected(s => s.includes(id) ? s.filter(v => v !== id) : [...s, id])}
        documents={documents} settings={() => setSheet('settings')}/>
      {capabilities.error && <RequestError message={capabilities.error} retry={capabilities.reload}/>}
      {capabilities.data && !sources.length && <p className="rs-note">Выберите доступные источники для поиска.</p>}
      <div className="rs-suggestions">{suggestions.map(({ text, icon }) => <button key={text} onClick={() => { setQuestion(text); inputRef.current?.focus() }}>
        <Icon name={icon} size={15}/>{text}</button>)}</div>
      <section className="rs-recent"><div className="rs-section-head"><h2>Недавние</h2><button className="rs-link" onClick={() => setSheet('history')}>Все исследования<Icon name="arrow" size={13}/></button></div>
        {recent.slice(0, 5).map(item => <button key={item.researchId} onClick={() => openItem(item)} disabled={busy}>
          <Icon name={item.mode === 'trends' ? 'trends' : 'answer'} size={16}/><span>{item.question}</span><small>{dateLabel(item.createdAt)}</small><Icon name="arrow" size={14}/></button>)}
        {!recent.length && !historyError && <p>Здесь появятся ваши исследования</p>}
        {historyError && <RequestError message={historyError} retry={() => setRefresh(i => i + 1)}/>}
      </section>
      {error && <RequestError message={error}/>}
    </div> : <>
      <span className="rs-sr" role="status">{!busy && lastResult && 'Ответ готов. ' + lastResult.question}</span>
      <div className="rs-conversation">
        {turns.map((turn, i) => <div key={turn.result?.researchId ?? i} className="rs-turn" ref={i === turns.length - 1 ? latest : undefined}>
          <header className="rs-question"><p className="rs-eyebrow">Вопрос</p><p>{turn.query.question}</p></header>
          {turn.result ? <ResearchReport result={turn.result} busy={busy} depth={turn.query.depth} refine={turn.query.sources ? () => refine(turn) : undefined} retry={() => run({ ...turn, repeatId: turn.result!.researchId })} remove={() => remove(turn.result!.researchId)}/>
            : turn.error ? <RequestError message={turn.error} retry={() => run(turn, i === turns.length - 1)}/>
            : <Progress steps={steps} stop={() => controller.current?.abort()}/>}
        </div>)}
        {error && <RequestError message={error}/>}
      </div>
      {lastResult && <div className="rs-dock"><div className="rs-follow-scope"><span>{lastTurn?.query.sources?.map(s => sourceNames[s]).join(' · ') || 'Источники исходного исследования'} · {followPrivacy ? 'Личные выдержки разрешены модели' : 'Личные выдержки остаются в профиле'}</span>
        <button className="rs-icon" aria-label="Настройки уточнения" onClick={() => setSheet('settings')}><Icon name="settings" size={15}/></button></div><form className="rs-followup" onSubmit={e => { e.preventDefault(); submitFollowup() }}>
        <QuestionInput label="Задать уточняющий вопрос" value={next} change={setNext} send={submitFollowup}/>
        <SendButton label="Отправить уточнение" disabled={busy || !next.trim()}/>
      </form></div>}
    </>}
    {sheet === 'history' && <HistoryDrawer close={() => setSheet(undefined)} open={item => { setSheet(undefined); void openItem(item) }}/>}
    {sheet === 'documents' && <Drawer title="Мои документы" close={() => setSheet(undefined)}><KnowledgePanel input={fileInput}/></Drawer>}
    {sheet === 'settings' && thread && lastTurn && <Drawer title="Настройки уточнения" close={() => setSheet(undefined)}>
      <div className="rs-stack"><div><h3>Область исследования</h3><p className="rs-note">
        {lastTurn.query.domain ? domainNames[lastTurn.query.domain] : 'Область исходного исследования'} · {lastTurn.query.sources?.map(s => sourceNames[s]).join(', ') || 'Источники исходного исследования'}
      </p></div><label className="rs-option rs-privacy"><span>Передавать личные выдержки модели{provider && ` через ${provider}`}<small>
        {lastTurn.query.allowPrivateToModel ? 'Разрешено в исходном исследовании. Вы можете сузить доступ для уточнения.' : 'Исходное исследование ограничивает передачу личных выдержек.'}
      </small></span><input type="checkbox" role="switch" disabled={!lastTurn.query.allowPrivateToModel} checked={followPrivacy}
        onChange={e => applySettings({ ...settings, allowPrivateToModel: e.target.checked })}/></label></div>
    </Drawer>}
    {sheet === 'settings' && !thread && <SettingsDrawer initial={settings} profile={profile} profileError={profileError} provider={provider}
      updated={setProfile} save={applySettings} close={() => setSheet(undefined)}/>}
  </div>
}
