export const POLZA_CHAT_URL = 'https://polza.ai/api/v1/chat/completions'
export const POLZA_DEFAULT_MODEL = 'google/gemini-3.5-flash-lite'
export const POLZA_DEFAULT_VISION_MODEL = 'mistralai/mistral-small-3.2-24b-instruct'

const gateways = {
  polza: { url: POLZA_CHAT_URL, label: 'Polza AI', keyVariable: 'POLZA_API_KEY', defaultModel: POLZA_DEFAULT_MODEL },
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', label: 'OpenRouter', keyVariable: 'OPENROUTER_API_KEY', defaultModel: 'openrouter/free' },
} as const

export type GatewayProvider = keyof typeof gateways
export const chatGateway = (provider: GatewayProvider) => gateways[provider]

export function chatHeaders(provider: GatewayProvider, apiKey: string, title?: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`,
    ...(provider === 'openrouter' && title ? { 'X-OpenRouter-Title': title } : {}) }
}

export function explicitGateway(env: NodeJS.ProcessEnv): GatewayProvider | undefined {
  const provider = env.LLM_PROVIDER?.trim()
  if (!provider) return undefined
  if (provider === 'polza' || provider === 'openrouter') return provider
  throw new Error('LLM_PROVIDER должен быть polza или openrouter.')
}

export function gatewayConfiguration(env: NodeJS.ProcessEnv, provider: GatewayProvider) {
  const { keyVariable, defaultModel } = chatGateway(provider)
  const apiKey = env[keyVariable]?.trim()
  const model = (provider === 'polza' ? env.POLZA_MODEL : env.OPENROUTER_MODEL)?.trim() || defaultModel
  return { provider, apiKey, model }
}

export function gatewayFromEnvironment(env: NodeJS.ProcessEnv, explicit = explicitGateway(env)) {
  const gateway = gatewayConfiguration(env, explicit ?? (env.POLZA_API_KEY?.trim() ? 'polza' : 'openrouter'))
  if (!gateway.apiKey && explicit) throw new Error(`Настройте ${chatGateway(explicit).keyVariable} на сервере.`)
  return gateway
}
