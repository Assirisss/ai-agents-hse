import type { BriefingFact, DomainSnapshot, Insight, OrchestratorReply } from './orchestrator.js'

/** Resolve evidence in the rule's order, including facts hidden on a summary card. */
export function insightEvidence({ basedOn }: Insight, sections: DomainSnapshot[]) {
  const facts = new Map<string, { section: string; fact: BriefingFact }>()
  for (const section of sections) {
    for (const fact of section.facts) facts.set(fact.id, { section: section.title, fact })
  }
  return basedOn.flatMap(id => facts.get(id) ?? [])
}

/** Details that add to the headline in the plain-text briefing and on empty cards. */
export function briefingDetails({ facts, status }: DomainSnapshot) {
  const nextPayment = facts.find(fact => fact.id.startsWith('finance.payment.'))
  return facts.filter(fact => {
    switch (fact.id) {
      case 'planning.next':
      case 'planning.window':
      case 'wardrobe.weather':
        return true
      case 'wardrobe.outfit':
        return status === 'error' && fact.value !== 'не выбран'
      case 'finance.previousIncome':
      case 'finance.previousExpense':
      case 'finance.payments':
      case 'health.week':
      case 'health.goal':
        return !['0', '0,00 ₽', '0 ккал', 'нет записей'].includes(fact.value)
      default:
        return fact === nextPayment
    }
  })
}

export function shortStepSummary(text: string) {
  return text.trimStart().slice(0, 160).split(/[\r\n]/, 1)[0].trimEnd()
}

export const askLimits = { message: 1000, history: 12, content: 4000, drafts: 24 } as const

type SavedTurn = { question: string; reply?: OrchestratorReply }
export function conversationContext(turns: SavedTurn[]) {
  const history = turns.filter(({ reply }) => reply?.modelSafeAnswer && (!reply.steps.length || reply.steps.some(s => s.status !== 'error')))
    .slice(-askLimits.history / 2).flatMap(({ question, reply }) => [
      { role: 'user' as const, content: question.slice(0, askLimits.content) },
      { role: 'assistant' as const, content: reply!.modelSafeAnswer.slice(0, askLimits.content) },
    ])
  const pendingDrafts = turns.flatMap(turn => turn.reply?.drafts ?? []).slice(-askLimits.drafts).map(({ domain, id }) => ({ domain, id }))
  return { history, pendingDrafts }
}

export function insightExpired(insight: Insight, now = new Date()) {
  if (!insight.date || !insight.timeZone) return true
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: insight.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return insight.date !== today
}

export function completedInsightAction(reply: OrchestratorReply) {
  return reply.steps.length > 0 && reply.steps.every(step => step.status === 'ok')
}
