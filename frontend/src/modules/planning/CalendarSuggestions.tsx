import { useRef, useState } from 'react'
import type { Insight } from '../../../../shared/orchestrator'
import { insightExpired } from '../../../../shared/orchestrator-display.mjs'
import type { SectionDestination } from '../../sectionRoute'
import { errorText, insightFeedback } from '../orchestrator/api'
import Insights from '../orchestrator/Insights'
import { openInsightDraft } from '../orchestrator/openInsightDraft'
import { useBriefing } from '../orchestrator/useBriefing'
import { usePlanning } from './context'

export default function CalendarSuggestions({ onOpenSection }: { onOpenSection: (destination: SectionDestination) => void }) {
  const { revision, now } = usePlanning()
  const { briefing, refresh } = useBriefing(revision)
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  const [error, setError] = useState('')
  const insights = briefing?.insights.filter(insight => {
    const action = insight.action
    return !insightExpired(insight, new Date(now)) && (action?.kind === 'calendar_draft' || action?.kind === 'payment_draft')
  }) ?? []

  async function act(insight: Insight) {
    const action = insight.action
    if (active.current || insightExpired(insight) || (action?.kind !== 'calendar_draft' && action?.kind !== 'payment_draft')) return
    active.current = true
    setBusy(true)
    setError('')
    try { onOpenSection(await openInsightDraft(action)) }
    catch (cause) { setError(errorText(cause)); refresh() }
    finally { active.current = false; setBusy(false) }
  }

  async function feedback(insight: Insight, action: 'dismiss' | 'snooze') {
    setError('')
    try { await insightFeedback(insight.id, insight.fingerprint, action); refresh() }
    catch (cause) { setError(errorText(cause)) }
  }

  if (!insights.length && !error) return null
  return <section className="pl-section" aria-labelledby="pl-suggestions-title">
    <h2 id="pl-suggestions-title">Ассистент предлагает</h2>
    {error && <p role="alert" className="pl-notice error">{error}</p>}
    <Insights insights={insights} briefing={briefing} onAction={act} onFeedback={feedback} busy={busy} />
  </section>
}
