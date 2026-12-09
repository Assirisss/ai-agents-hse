import { DEFAULT_AGENT_MODEL, RunpodPlanner } from '../llm/runpod.js'
import { OllamaPlanner, OpenRouterPlanner, type ResearchPlanner } from '../trends/planner.js'

// Production supplies the shared trend planner. The standalone eval uses the same provider order.
export function selectOrchestratorPlanner(env: NodeJS.ProcessEnv, shared?: ResearchPlanner): ResearchPlanner | undefined {
  if (env.RUNPOD_LLM_ENDPOINT_ID?.trim()) return shared ?? new RunpodPlanner(env.RUNPOD_LLM_ENDPOINT_ID.trim(), env.RUNPOD_API_KEY?.trim() || '', env.RUNPOD_LLM_MODEL?.trim() || DEFAULT_AGENT_MODEL)
  const key = env.OPENROUTER_API_KEY?.trim(), override = env.ORCHESTRATOR_OPENROUTER_MODEL?.trim()
  if (key && (override || !shared)) return new OpenRouterPlanner(key, override || env.TREND_OPENROUTER_MODEL?.trim() || env.OPENROUTER_MODEL?.trim() || 'openrouter/free')
  return shared ?? (env.TREND_LLM_MODEL?.trim() ? new OllamaPlanner(env.TREND_LLM_MODEL.trim(), env.TREND_LLM_URL || 'http://127.0.0.1:11434') : undefined)
}
