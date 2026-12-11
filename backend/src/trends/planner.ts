import { z } from 'zod'
import { ModelError } from '../llm/errors.js'
import { chatGateway, chatHeaders, type GatewayProvider } from '../llm/gateway.js'
import { readLimitedText } from './http.js'

export type ToolDefinition = { name: string; description: string; parameters: Record<string, unknown> }
export type ToolCall = { id?: string; name: string; arguments: unknown }
export type AgentMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_call_id?: string
  tool_name?: string
  tool_calls?: { id?: string; function: { name: string; arguments: unknown } }[]
}
export type PlannerResult = { content: string; calls: ToolCall[]; model?: string; usage?: { promptTokens: number; completionTokens: number; costUsd: number | null } }
export interface ResearchPlanner {
  readonly provider?: string
  readonly submissions?: number
  forRun?(): ResearchPlanner
  localSession?(): ResearchPlanner | undefined
  next(messages: AgentMessage[], tools: ToolDefinition[], signal: AbortSignal, onStatus?: (status: 'queued' | 'running') => void): Promise<PlannerResult>
}

export function isLocalOllama(base: string) {
  const url = new URL(base)
  return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal', 'ollama'].includes(url.hostname)
}

export class OllamaPlanner implements ResearchPlanner {
  readonly provider = 'ollama'
  constructor(private model: string, private baseUrl = 'http://127.0.0.1:11434', private fetcher: typeof fetch = fetch, private redirect?: RequestRedirect) {}
  localSession() { return isLocalOllama(this.baseUrl) ? new OllamaPlanner(this.model, this.baseUrl, this.fetcher, 'error') : undefined }
  async next(messages: AgentMessage[], tools: ToolDefinition[], signal: AbortSignal) {
    const response = await this.fetcher(new URL('/api/chat', this.baseUrl), {
      method: 'POST', redirect: this.redirect, signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, stream: false, messages, tools: tools.map((tool) => ({ type: 'function', function: tool })), options: { temperature: 0, num_predict: 1400 } }),
    })
    if (!response.ok) { await response.body?.cancel(); throw new Error(`Планировщик ответил HTTP ${response.status}`) }
    const envelope = z.object({ message: z.object({ content: z.string().default(''), tool_calls: z.array(z.object({ function: z.object({ name: z.string().max(80), arguments: z.unknown() }) })).max(12).optional() }) })
      .parse(JSON.parse(await readLimitedText(response, 128000)))
    return { content: envelope.message.content.slice(0, 4000), calls: (envelope.message.tool_calls || []).map((call) => ({ name: call.function.name, arguments: call.function.arguments })) }
  }
}

/** Models that OpenRouter cannot route with temperature or forced tool_choice; learned at runtime. */
const compatModels = new Set<string>()

/** OpenAI-compatible tool calls. Tools execute in the application. */
export class GatewayPlanner implements ResearchPlanner {
  readonly provider: GatewayProvider
  submissions = 0
  private selectedFreeModel?: string
  private pinFreeModel = false
  private readonly model: string
  constructor(private apiKey: string, model?: string, private fetcher: typeof fetch = fetch,
    private readonly options: { requireToolCall?: boolean; gateway?: GatewayProvider } = {}) {
    this.provider = options.gateway ?? 'openrouter'
    this.model = model ?? chatGateway(this.provider).defaultModel
  }
  forRun(): ResearchPlanner {
    const planner = new GatewayPlanner(this.apiKey, this.model, this.fetcher, this.options)
    planner.pinFreeModel = true
    return planner
  }
  async next(messages: AgentMessage[], tools: ToolDefinition[], signal: AbortSignal) {
    const transport = messages.map((message) => message.role === 'tool'
      ? { role: 'tool', tool_call_id: message.tool_call_id, content: message.content }
      : { role: message.role, content: message.content, ...(message.tool_calls?.length ? { tool_calls: message.tool_calls.map((call) => ({ id: call.id, type: 'function', function: { name: call.function.name, arguments: typeof call.function.arguments === 'string' ? call.function.arguments : JSON.stringify(call.function.arguments) } })) } : {}) })
    const model = this.selectedFreeModel || this.model
    const { requireToolCall } = this.options
    const { label, keyVariable, url } = chatGateway(this.provider)
    const usesOpenRouter = this.provider === 'openrouter'
    const forcedFinalTool = tools.length === 1 && ['finish_research', 'finish_chat'].includes(tools[0].name)
    const toolChoice = requireToolCall ? 'required' : forcedFinalTool ? { type: 'function', function: { name: tools[0].name } } : 'auto'
    const send = (compat: boolean) => {
      this.submissions++
      return this.fetcher(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
        headers: chatHeaders(this.provider, this.apiKey, 'AI Agents HSE - Trend research'),
        body: JSON.stringify({
          model, messages: transport, max_tokens: tools.some((tool) => tool.name.startsWith('finish_')) ? 4000 : 1800,
          ...((usesOpenRouter || tools.length) && { tools: tools.map(tool => ({ type: 'function', function: tool })) }),
          // Some OpenRouter models reject temperature and forced tool_choice; compatibility mode drops both.
          ...((!compat || requireToolCall) && { temperature: 0, ...((usesOpenRouter || tools.length) && { tool_choice: toolChoice }) }),
          ...(usesOpenRouter && { provider: { require_parameters: true, ...(requireToolCall && { allow_fallbacks: false }) } }),
        }),
      })
    }
    const compat = usesOpenRouter && compatModels.has(model)
    let response = await send(compat)
    if (usesOpenRouter && response.status === 404 && !compat && !requireToolCall) {
      const text = await readLimitedText(response, 16000).catch(() => '')
      if (text.includes('Filter by Parameters')) { compatModels.add(model); response = await send(true) }
      else response = new Response(null, { status: 404 })
    }
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 401) throw new ModelError('credentials', `${label} отклонил API-ключ (HTTP 401). Проверьте ${keyVariable} на сервере.`)
      throw new Error(`${label} ответил HTTP ${response.status}`)
    }
    const envelope = z.object({ model: z.string().optional(), usage: z.object({ prompt_tokens: z.number().nonnegative().default(0), completion_tokens: z.number().nonnegative().default(0), cost: z.number().nonnegative().optional() }).optional(), choices: z.array(z.object({ message: z.object({ content: z.string().nullable().optional(), tool_calls: z.array(z.object({ id: z.string().min(1).max(200), function: z.object({ name: z.string().max(80), arguments: z.string().max(16000) }) })).max(12).optional() }) })).min(1) })
      .parse(JSON.parse(await readLimitedText(response, 128000)))
    if (usesOpenRouter && this.pinFreeModel && this.model === 'openrouter/free' && !this.selectedFreeModel && envelope.model?.endsWith(':free')) this.selectedFreeModel = envelope.model
    const message = envelope.choices[0].message
    return { model: envelope.model, usage: envelope.usage ? { promptTokens: envelope.usage.prompt_tokens, completionTokens: envelope.usage.completion_tokens, costUsd: usesOpenRouter ? envelope.usage.cost ?? null : null } : undefined, content: (message.content || '').slice(0, 4000), calls: (message.tool_calls || []).map((call) => ({ id: call.id, name: call.function.name, arguments: call.function.arguments })) }
  }
}

export { GatewayPlanner as OpenRouterPlanner }
