import { useState } from 'react'
import type { ResearchDepth, ResearchResult, ResearchSource, ResearchStep } from '../../../../shared/research'
import { Icon } from './icons'
import { counted, dateLabel } from './labels'
import { Sources, SourceSave, type SaveFeedback } from './Sources'
import { Answer } from './Answer'
import { errorMessage, exportReport, saveAnswer, saveSource } from './api'

const legacyStepNames: Record<string, string> = {
  model_plan: 'Составляю план поиска', plan_research: 'Проверяю план поиска', model_refine: 'Уточняю поиск',
  model_finish: 'Готовлю ответ', model_resolve: 'Уточняю тему продолжения', read_source: 'Читаю источник',
  search_knowledge: 'Ищу в базе знаний', search_web: 'Ищу в интернете', search_memory: 'Изучаю прошлые исследования',
  assess_evidence: 'Проверяю цитаты', finish_research: 'Проверяю ответ', collect_trend_signals: 'Проверяю публикации в RSS',
}
function Trace({ result }: { result: ResearchResult }) {
  const groups: ResearchStep[][] = []
  for (const step of result.trace) {
    const last = groups.at(-1)
    if (last?.[0].tool === step.tool) last.push(step)
    else groups.push([step])
  }
  return <details className="rs-trace"><summary><span className="rs-key">Как искал</span>
    <span>{counted(result.trace.length, ['шаг', 'шага', 'шагов'])} · {(result.metrics.durationMs / 1000).toLocaleString('ru', { maximumFractionDigits: 1 })} с</span><Icon name="down" size={13}/></summary>
    <ol>{groups.map((group, i) => <li key={i}>{group.map((step, j) => <div className={step.status === 'error' ? 'is-failed' : ''} key={j}>
      <span>{step.label || legacyStepNames[step.tool] || (step.status === 'error' ? 'Не удалось выполнить шаг' : step.summary)}</span>
      <small>{step.status === 'error' ? step.summary : step.cached ? 'Из кэша' : ''}{(step.status === 'error' || step.cached) && ' · '}{step.durationMs} мс</small>
    </div>)}</li>)}</ol>
  </details>
}

function signalSources(ids: string[], sources: ResearchSource[]) {
  return sources.filter(s => ids.includes(s.id) || s.evidenceRefs?.some(id => ids.includes(id))).map(s => s.id)
}

export default function ResearchReport({ result, retry, refine, remove, busy, depth }: { refine?: () => void; depth?: ResearchDepth; result: ResearchResult; retry: () => void; remove: () => void; busy: boolean }) {
  const [active, setActive] = useState('')
  const [copy, setCopy] = useState('')
  const [drawer, setDrawer] = useState<{ selected?: string }>()
  const [feedback, setFeedback] = useState<Record<string, SaveFeedback>>({})
  const [answerSaved, setAnswerSaved] = useState<SaveFeedback>()
  const trends = result.trends
  const signals = trends?.signals ?? []
  const signal = signals.find(s => s.id === active)
  const highlighted = signal ? signalSources(signal.evidenceIds, result.sources) : []
  const start = trends && new Date(Date.parse(trends.referenceTime) - trends.windowDays * 86400000)
  const statusReason = (result.status === 'failed' && result.trace.find(step => step.status === 'error')?.summary) || result.gaps[0] || result.stopReason
  const confidence = { high: 'Высокая', medium: 'Средняя', low: 'Низкая' }[result.confidence]
  async function save(id?: string) {
    const update = (value: SaveFeedback) => id ? setFeedback(old => ({ ...old, [id]: value })) : setAnswerSaved(value)
    update({ state: 'pending', message: '' })
    try {
      const saved = id ? await saveSource(result.researchId, id, result.knowledgeSuggestions?.find(s => s.sourceId === id)?.note) : await saveAnswer(result.researchId)
      update({ state: 'done', message: saved.deduplicated ? 'Уже в базе знаний' : 'Сохранено в базу' })
    } catch (cause) { update({ state: 'error', message: errorMessage(cause) }) }
  }
  async function exportAnswer(download = false) {
    try {
      const { markdown } = await exportReport(result.researchId)
      if (download) {
        const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
        const link = document.createElement('a')
        link.href = url
        link.download = 'research-' + result.researchId + '.md'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        setCopy('Файл подготовлен')
      } else {
        await navigator.clipboard.writeText(markdown)
        setCopy('Ответ скопирован')
      }
    } catch (cause) { setCopy(errorMessage(cause)) }
  }
  return <article className="rs-report" aria-label="Результат исследования">
    <Trace result={result}/>
    {trends && <section className="rs-signals"><h3>Сигналы</h3>
      {signals.length === 0 && <p className="rs-note">За выбранный период сигналов нет.</p>}
      {signals.map(s => <button key={s.id} aria-pressed={active === s.id} onClick={() => setActive(active === s.id ? '' : s.id)}>
        <span className="rs-row"><strong>{s.title}</strong><span className={'rs-signal-tag rs-' + s.signal}>{{ rising: 'Растёт', new: 'Новое', watch: 'Наблюдать' }[s.signal]}</span></span>
        <span className="rs-signal-metric"><span className="rs-key">Динамика</span><span>{s.growthPercent !== null && (s.growthPercent > 0 ? '+' : '') + s.growthPercent + '% · '}{s.currentMentions} против {s.previousMentions} публикаций · {counted(s.sourceCount, ['издатель', 'издателя', 'издателей'])}</span></span>
        {start && <span className="rs-signal-metric"><span className="rs-key">Период</span><small>{dateLabel(start.toISOString())} — {dateLabel(trends.referenceTime)}</small></span>}
      </button>)}
    </section>}
    {result.sources.length > 0 && <Sources result={result} highlighted={highlighted} drawer={drawer} setDrawer={setDrawer} feedback={feedback} save={save}/>}
    <section><h2 className="rs-answer-title">Ответ</h2>{result.status !== 'completed' && <aside className={'rs-verdict rs-' + result.status}>
      <strong>{result.status === 'failed' ? 'Исследование не удалось' : 'Неполный ответ'}</strong>
      <p>{statusReason}</p>
      <button className="rs-link" disabled={busy} onClick={result.status === 'failed' || !refine ? retry : refine}>
        {result.status === 'failed' || !refine ? 'Повторить' : depth === 'deep' ? 'Расширить источники' : 'Глубже'} <Icon name="arrow" size={13}/>
      </button></aside>}<Answer result={result} open={id => setDrawer({ selected: id })}/></section>
    {!!result.knowledgeSuggestions?.length && <section className="rs-save-suggestions"><h3 className="rs-key">Для базы знаний</h3>
      {result.knowledgeSuggestions.map(item => <div key={item.sourceId}><strong>{result.sources.find(s => s.id === item.sourceId)?.title}</strong>
        <p className="rs-note">{item.note}</p><SourceSave label="Сохранить" feedback={feedback[item.sourceId]} save={() => save(item.sourceId)}/></div>)}
    </section>}
    <footer className="rs-response-footer"><div className="rs-rating"><span className="rs-key">Уверенность</span><span className={'rs-confidence rs-confidence-' + result.confidence}><Icon name="shield" size={14}/>{confidence}</span></div>
      {result.gaps.length > 0 && <details className="rs-gaps"><summary><span className="rs-key">Чего не хватило</span> {counted(result.gaps.length, ['пункт', 'пункта', 'пунктов'])} <Icon name="down" size={12}/></summary>
        <ul>{result.gaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul></details>}
      <div className="rs-actions"><button className="rs-icon" aria-label="Копировать ответ" title="Копировать ответ" onClick={() => exportAnswer()}><Icon name="copy"/></button>
        <button className="rs-icon" aria-label="Повторить исследование" title="Повторить" disabled={busy} onClick={retry}><Icon name="memory"/></button>
        <button className="rs-icon" aria-label="Удалить исследование" title="Удалить" disabled={busy} onClick={remove}><Icon name="trash"/></button></div>
      <div className="rs-export"><SourceSave label="Сохранить ответ" feedback={answerSaved} save={() => save()}/>
        <button className="rs-link" onClick={() => exportAnswer(true)}>Скачать .md</button></div>
      {copy && <small role="status">{copy}</small>}
    </footer>
  </article>
}
