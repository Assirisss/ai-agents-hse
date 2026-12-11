import { ZodError } from 'zod'
import { ModelError } from '../llm/errors.js'
import { readLimitedText } from '../trends/http.js'
import { completionEnvelope, completionRequest, type CompletionInput, type CompletionOutput, type HealthCompletion } from './completion.js'
import { HealthError } from './schema.js'

export const HEALTH_OPENROUTER_DEFAULT_MODEL = 'google/gemini-2.5-flash-lite'

export function openRouterHealthError(error: unknown) {
  if (error instanceof HealthError) return error
  if (error instanceof ModelError && error.code === 'credentials') return new HealthError(error.message, 503)
  const status = error instanceof Error ? /^OpenRouter ответил HTTP (\d{3})$/.exec(error.message)?.[1] : undefined
  if (status === '401' || status === '403') return new HealthError('OpenRouter не принял ключ или права доступа. Проверьте OPENROUTER_API_KEY на сервере.', 503)
  if (status === '402') return new HealthError('OpenRouter отклонил запрос из-за оплаты. Проверьте баланс.', 503)
  if (status === '429') return new HealthError('OpenRouter временно ограничил запросы. Повторите позже.', 429)
  if (status === '400' || status === '404') return new HealthError('OpenRouter не принял запрос к спортивной модели. Проверьте доступность модели и поддержку инструментов или структурированного ответа.', 503)
  if (error instanceof Error && error.name === 'TimeoutError') return new HealthError('Время ожидания OpenRouter истекло. Повторите запрос вручную.', 408)
  if (error instanceof ZodError || error instanceof SyntaxError) return new HealthError('OpenRouter вернул некорректный ответ спортивной модели.', 502)
  return new HealthError('Не удалось получить ответ спортивной модели через OpenRouter.', 503)
}

export class HealthOpenRouterCompletion implements HealthCompletion {
  constructor(private readonly key: string, readonly model: string, private readonly fetcher: typeof fetch = fetch) {}

  async complete(input: CompletionInput, signal: AbortSignal): Promise<CompletionOutput> {
    const active = AbortSignal.any([signal, AbortSignal.timeout(60000)])
    active.throwIfAborted()
    try {
      const response = await this.fetcher('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', redirect: 'error', signal: active,
        headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...completionRequest(input, this.model), provider: { require_parameters: true, allow_fallbacks: false } }),
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`OpenRouter ответил HTTP ${response.status}`)
      }
      const envelope = completionEnvelope.parse(JSON.parse(await readLimitedText(response, 256000)))
      active.throwIfAborted()
      const choice = envelope.choices[0]
      if (choice.finish_reason !== 'stop') throw new HealthError('OpenRouter вернул незавершённый ответ спортивной модели.', 502)
      return { text: choice.message.content, model: envelope.model || this.model, promptTokens: envelope.usage?.prompt_tokens ?? null,
        completionTokens: envelope.usage?.completion_tokens ?? null, executionMs: null, delayMs: null }
    } catch (error) {
      if (signal.aborted) throw new HealthError('Запрос отменён.', 408)
      throw openRouterHealthError(active.aborted ? active.reason : error)
    }
  }
}
