import type { Briefing, Insight, OrchestratorSettings } from '../../../../shared/orchestrator'
import { insightExpired, insightEvidence } from '../../../../shared/orchestrator-display.mjs'
import { Icon } from '../research/icons'
import { domainNames, domains } from './domains'

export type InsightActions = {
  onAction: (insight: Insight, opener: HTMLButtonElement) => void
  onFeedback: (insight: Insight, action: 'dismiss' | 'snooze') => void
  busy: boolean
}

const severityNames = { warning: 'Важно', suggestion: 'Совет', info: 'К сведению' }
const checkLabels = { triggered: 'Есть подсказка', clear: 'В норме', hidden: 'Скрыто', skipped: 'Пропущено' }

export default function Insights({ insights, briefing, onAction, onFeedback, busy }: InsightActions & { insights: Insight[]; briefing: Briefing | null }) {
  return <ul className="or-insights">
    {insights.map(insight => {
      const { id, severity, title, detail, domains, action } = insight
      // Restored conversations can contain yesterday's insight with the same fact IDs.
      const current = briefing?.insights.find(item => item.id === id)
      const stale = insightExpired(insight) || (!current || current.fingerprint !== insight.fingerprint)
      if (!current && briefing?.date === insight.date && briefing.checks.some(c => c.rule === insight.rule && c.status === 'hidden')) return null
      const evidence = briefing && current?.fingerprint === insight.fingerprint ? insightEvidence(insight, briefing.sections) : []
      return <li key={id} data-severity={severity}>
        <div className="or-insight-body">
          <div className="or-tags">
            <span className="or-severity">{severityNames[severity]}</span>
            {domains.map(domain => <span className="or-tag" key={domain}>{domainNames[domain]}</span>)}
          </div>
          <h3>{title}</h3>
          <p>{detail}</p>
          <details className="or-evidence">
            <summary>Почему?</summary>
            {evidence.length ? evidence.map(({ section, fact }) => <p key={fact.id}><span>{section}</span> · {fact.label} — {fact.value}</p>)
              : <p>Факты этой подсказки недоступны в текущей сводке.</p>}
          </details>
        </div>
        <div className="or-insight-actions">
        {action && <button type="button" className="or-link" disabled={stale || (action.kind === 'ask' && busy)}
          onClick={event => onAction(insight, event.currentTarget)}>
          {stale ? 'Подсказка устарела — обновите сводку' : action.label}<Icon name={action.kind === 'ask' ? 'answer' : 'arrow'} size={14}/>
        </button>}
        {current && !stale && <div>
          <button type="button" className="or-link" onClick={() => onFeedback(insight, 'dismiss')}>Скрыть</button>
          <button type="button" className="or-link" title="Напомнить через 2 часа" onClick={() => onFeedback(insight, 'snooze')}>Позже</button>
        </div>}
        </div>
      </li>
    })}
  </ul>
}

export function Noticed({ briefing, settings, onSettings, ...actions }: InsightActions & {
  briefing: Briefing
  settings: OrchestratorSettings | null
  onSettings: (opener: HTMLButtonElement) => void
}) {
  const { checks, insights, sections, generatedAt, timeZone } = briefing
  const clear = checks.filter(check => check.status === 'clear').length
  const skipped = checks.filter(check => check.status === 'skipped').length
  const checkedAt = new Date(generatedAt).toLocaleTimeString('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' })
  return <section className="or-noticed" aria-labelledby="or-insights-title">
    <h2 id="or-insights-title"><Icon name="graph" size={20}/>Ассистент заметил</h2>
    <div className="or-check-info">
      <p>Проверено в <time dateTime={generatedAt}>{checkedAt}</time> · {checks.length} правил по данным {sections.length === domains.length ? 'всех' : 'выбранных'} разделов</p>
      {settings && <p>Утренняя сводка в Telegram {settings.telegramMorning ? '— в ' + settings.morningTime : 'выключена'}{' '}
        <button className="or-link" type="button" aria-haspopup="dialog" onClick={event => onSettings(event.currentTarget)}>Настроить</button>
      </p>}
    </div>
    {insights.length ? <Insights insights={insights} briefing={briefing} {...actions}/>
      : <p className="or-quiet"><Icon name="check" size={16}/>Ничего срочного · {clear} из {checks.length} проверок в норме{skipped > 0 && ', ' + skipped + ' пропущено'}</p>}
    <details className="or-checks" open={!insights.length}>
      <summary>Что я проверяю</summary>
      <ul>{checks.map(check => <li key={check.rule} data-status={check.status}>
        <span className="or-check-mark" aria-hidden="true">{check.status === 'clear' ? <Icon name="check" size={14}/> : check.status === 'triggered' ? '●' : '—'}</span>
        <div><span className="or-sr-only">{checkLabels[check.status]}. </span><strong>{check.title}</strong><p>{check.detail}</p></div>
      </li>)}</ul>
    </details>
  </section>
}
