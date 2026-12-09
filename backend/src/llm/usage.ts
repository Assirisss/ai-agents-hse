import type { ModelUsage } from '../../../shared/orchestrator.js'
import type { PlannerResult } from '../trends/planner.js'

export function emptyUsage(): ModelUsage {
  return { modelCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: 0 }
}

/** A failed call counts as an attempt. An unreported charge makes the total unknown. */
export async function measureCall(usage: ModelUsage, call: () => Promise<PlannerResult>) {
  usage.modelCalls = (usage.modelCalls ?? 0) + 1
  let output: PlannerResult | undefined
  try {
    output = await call()
    return output
  } finally {
    for (const key of ['promptTokens', 'completionTokens', 'costUsd'] as const) {
      const value = output?.usage?.[key], total = usage[key]
      usage[key] = total === null || value == null ? null : total + value
    }
  }
}
