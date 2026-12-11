import { StructuredHealthAssistant, UnavailableHealthAssistant, type HealthAssistant } from './ai.js'
import { RunpodPlanner } from '../llm/runpod.js'
import { OpenRouterPlanner, type ResearchPlanner } from '../trends/planner.js'
import { HEALTH_OPENROUTER_DEFAULT_MODEL, HealthOpenRouterCompletion } from './openrouter.js'
import { HEALTH_MODEL, HealthRunpodCompletion } from './runpod.js'

type HealthAiConfiguration = { assistant: HealthAssistant; monthlyLimit: number; planner?: ResearchPlanner; warning: string | null }

/** Resolve once at startup; invalid optional AI settings must not disable the diary. */
export function healthAiConfiguration(env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch): HealthAiConfiguration {
  const rawLimit = env.HEALTH_AI_MONTHLY_REQUEST_LIMIT?.trim() || '100'
  const validLimit = /^\d+$/.test(rawLimit) && Number(rawLimit) <= 10000
  const monthlyLimit = validLimit ? Number(rawLimit) : 0
  const provider = env.HEALTH_AI_PROVIDER?.trim() || 'runpod'
  const endpoint = env.HEALTH_RUNPOD_ENDPOINT_ID?.trim()
  const runpodKey = env.HEALTH_RUNPOD_API_KEY?.trim() || env.RUNPOD_API_KEY?.trim()
  const openRouterKey = env.OPENROUTER_API_KEY?.trim()
  const invalid: string[] = []
  if (!validLimit) invalid.push('HEALTH_AI_MONTHLY_REQUEST_LIMIT: требуется целое число от 0 до 10000')
  if (provider === 'openrouter') {
    if (!openRouterKey) invalid.push('OPENROUTER_API_KEY: ключ не задан')
  } else if (provider === 'runpod') {
    if (endpoint && !/^[A-Za-z0-9_-]{1,80}$/.test(endpoint)) invalid.push('HEALTH_RUNPOD_ENDPOINT_ID: неверный формат')
    if (endpoint && !runpodKey) invalid.push('HEALTH_RUNPOD_API_KEY / RUNPOD_API_KEY: ключ не задан')
  } else invalid.push('HEALTH_AI_PROVIDER: укажите runpod или openrouter')
  if (invalid.length) return {
    assistant: new UnavailableHealthAssistant({ code: 'invalid-configuration', message: provider === 'openrouter'
      ? 'Тренер недоступен из-за ошибки настройки OpenRouter. Ручной дневник работает. Проверьте настройки сервера и перезапустите его.'
      : 'Тренер недоступен из-за ошибки настройки подключения. Ручной дневник работает. Проверьте настройки сервера и перезапустите его.' }),
    monthlyLimit,
    // Only fixed field names and reasons, never values or exception bodies.
    warning: `Спортивный AI отключён. ${invalid.join('; ')}`,
  }
  if (provider === 'openrouter' && openRouterKey) {
    const model = env.HEALTH_OPENROUTER_MODEL?.trim() || HEALTH_OPENROUTER_DEFAULT_MODEL
    return {
      assistant: new StructuredHealthAssistant(new HealthOpenRouterCompletion(openRouterKey, model, fetcher), 'openrouter'),
      planner: new OpenRouterPlanner(openRouterKey, model, fetcher, { requireToolCall: true }),
      monthlyLimit,
      warning: null,
    }
  }
  if (!endpoint) return { assistant: new UnavailableHealthAssistant(), monthlyLimit, warning: null }
  const completion = new HealthRunpodCompletion(endpoint, runpodKey!, env.HEALTH_RUNPOD_MODEL?.trim() || HEALTH_MODEL, fetcher)
  return {
    assistant: new StructuredHealthAssistant(completion, 'runpod'),
    planner: new RunpodPlanner(endpoint, runpodKey!, completion.model, fetcher),
    monthlyLimit,
    warning: null,
  }
}
