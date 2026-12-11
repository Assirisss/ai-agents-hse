import type { InsightAction } from '../../../../shared/orchestrator'
import { draftFromPayment } from '../finance/api'
import { planningApi } from '../planning/api'

export async function openInsightDraft(action: Extract<InsightAction, { kind: 'payment_draft' | 'calendar_draft' }>) {
  const signal = AbortSignal.timeout(15000)
  if (action.kind === 'calendar_draft') {
    const draft = await planningApi.calendarBlockDraft(action.block, signal)
    return { domain: 'planning' as const, draftId: draft.id }
  }
  const draft = await draftFromPayment(action.paymentId, signal, action.occurrence)
  return { domain: 'finance' as const, draftId: draft.id }
}
