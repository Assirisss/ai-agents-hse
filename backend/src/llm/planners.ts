import { GatewayPlanner, OllamaPlanner, type ResearchPlanner } from '../trends/planner.js'
import { explicitGateway, gatewayFromEnvironment } from './gateway.js'
import { DEFAULT_AGENT_MODEL, RunpodPlanner } from './runpod.js'

export function selectAgentPlanner(env: NodeJS.ProcessEnv, area: 'trends' | 'wardrobe' | 'orchestrator', shared?: ResearchPlanner, fetcher = fetch): ResearchPlanner | undefined {
  const selected = explicitGateway(env)
  const endpoint = env.RUNPOD_LLM_ENDPOINT_ID?.trim()
  if (!selected && endpoint) return shared ?? new RunpodPlanner(endpoint, env.RUNPOD_API_KEY?.trim() || '', env.RUNPOD_LLM_MODEL?.trim() || DEFAULT_AGENT_MODEL, fetcher)

  const { provider, apiKey, model } = gatewayFromEnvironment(env, selected)
  if (apiKey) {
    const override = provider === 'openrouter'
      ? (area === 'trends' ? env.TREND_OPENROUTER_MODEL : area === 'wardrobe' ? env.WARDROBE_OPENROUTER_MODEL : env.ORCHESTRATOR_OPENROUTER_MODEL)?.trim()
      : undefined
    if (area === 'orchestrator' && shared && !override && (shared.provider === provider || !selected && provider === 'openrouter')) return shared
    const inherited = provider === 'openrouter' && area === 'orchestrator' ? env.TREND_OPENROUTER_MODEL?.trim() : undefined
    return new GatewayPlanner(apiKey, override || inherited || model, fetcher, { gateway: provider })
  }

  const wardrobeModel = area === 'wardrobe' ? env.WARDROBE_LLM_MODEL?.trim() : undefined
  if (shared && !wardrobeModel) return shared
  const localModel = wardrobeModel || env.TREND_LLM_MODEL?.trim()
  const url = (wardrobeModel ? env.WARDROBE_LLM_URL : undefined) || env.TREND_LLM_URL
  return localModel ? new OllamaPlanner(localModel, url || 'http://127.0.0.1:11434', fetcher) : undefined
}
