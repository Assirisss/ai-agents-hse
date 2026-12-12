import { StructuredHealthAssistant, UnavailableHealthAssistant, type HealthAssistant } from './ai.js'
import { chatGateway, POLZA_DEFAULT_VISION_MODEL } from '../llm/gateway.js'
import { RunpodPlanner } from '../llm/runpod.js'
import { GatewayPlanner, type ResearchPlanner } from '../trends/planner.js'
import { HealthChatCompletion } from './chat-completion.js'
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
  const gateway = provider === 'openrouter' || provider === 'polza' ? chatGateway(provider) : undefined
  const gatewayKey = gateway ? env[gateway.keyVariable]?.trim() : undefined
  const invalid: string[] = []
  if (!validLimit) invalid.push('HEALTH_AI_MONTHLY_REQUEST_LIMIT: требуется целое число от 0 до 10000')
  if (gateway) {
    if (!gatewayKey) invalid.push(`${gateway.keyVariable}: ключ не задан`)
  } else if (provider === 'runpod') {
    if (endpoint && !/^[A-Za-z0-9_-]{1,80}$/.test(endpoint)) invalid.push('HEALTH_RUNPOD_ENDPOINT_ID: неверный формат')
    if (endpoint && !runpodKey) invalid.push('HEALTH_RUNPOD_API_KEY / RUNPOD_API_KEY: ключ не задан')
  } else invalid.push('HEALTH_AI_PROVIDER: укажите runpod, openrouter или polza')
  if (invalid.length) return {
    assistant: new UnavailableHealthAssistant({ code: 'invalid-configuration', message: gateway
      ? `Тренер недоступен из-за ошибки настройки ${gateway.label}. Ручной дневник работает. Проверьте настройки сервера и перезапустите его.`
      : 'Тренер недоступен из-за ошибки настройки подключения. Ручной дневник работает. Проверьте настройки сервера и перезапустите его.' }),
    monthlyLimit,
    // Only fixed field names and reasons, never values or exception bodies.
    warning: `Спортивный AI отключён. ${invalid.join('; ')}`,
  }
  if ((provider === 'openrouter' || provider === 'polza') && gatewayKey) {
    const model = provider === 'polza'
      ? env.HEALTH_POLZA_MODEL?.trim() || env.POLZA_MODEL?.trim() || POLZA_DEFAULT_VISION_MODEL
      : env.HEALTH_OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash-lite'
    return {
      assistant: new StructuredHealthAssistant(new HealthChatCompletion(provider, gatewayKey, model, fetcher), provider),
      planner: new GatewayPlanner(gatewayKey, model, fetcher, { gateway: provider, requireToolCall: true }),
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
