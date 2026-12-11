import { selectAgentPlanner } from '../llm/planners.js'
import type { ResearchPlanner } from '../trends/planner.js'

// Production supplies the shared trend planner. The standalone eval uses the same provider order.
export function selectOrchestratorPlanner(env: NodeJS.ProcessEnv, shared?: ResearchPlanner, fetcher = fetch): ResearchPlanner | undefined {
  return selectAgentPlanner(env, 'orchestrator', shared, fetcher)
}
