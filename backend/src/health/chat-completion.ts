import { ZodError } from 'zod'
import { chatGateway, chatHeaders, type GatewayProvider } from '../llm/gateway.js'
import { ModelError } from '../llm/errors.js'
import { readLimitedText } from '../trends/http.js'
import { completionEnvelope, completionRequest, type CompletionInput, type CompletionOutput, type HealthCompletion } from './completion.js'
import { HealthError } from './schema.js'

export function healthChatError(error: unknown, gateway: GatewayProvider) {
  if (error instanceof HealthError) return error
  const { label: name, keyVariable } = chatGateway(gateway)
  const status = error instanceof Error ? /\bHTTP (\d{3})$/u.exec(error.message)?.[1] : undefined
  const modelError = error instanceof ModelError ? error.code : undefined
  if (status === '401' || status === '403' || modelError === 'credentials') return new HealthError(`${name} не принял ключ или права доступа. Проверьте ${keyVariable} на сервере.`, 503)
  if (status === '402') return new HealthError(`${name} отклонил запрос из-за оплаты. Проверьте баланс.`, 503)
  if (status === '429' || modelError === 'rate_limit') return new HealthError(`${name} временно ограничил запросы. Повторите позже.`, 429)
  if (status === '400' || status === '404') return new HealthError(`${name} не принял запрос к спортивной модели. Проверьте доступность модели и поддержку инструментов или структурированного ответа.`, 503)
  if (modelError === 'timeout' || error instanceof Error && error.name === 'TimeoutError') return new HealthError(`Время ожидания ответа ${name} истекло. Повторите запрос вручную.`, 408)
  if (modelError === 'invalid_response' || error instanceof ZodError || error instanceof SyntaxError) return new HealthError(`${name} вернул некорректный ответ спортивной модели.`, 502)
  return new HealthError(`Не удалось получить ответ спортивной модели через ${name}.`, 503)
}

export class HealthChatCompletion implements HealthCompletion {
  constructor(private readonly gateway: GatewayProvider, private readonly key: string, readonly model: string, private readonly fetcher: typeof fetch = fetch) {}

  async complete(input: CompletionInput, signal: AbortSignal): Promise<CompletionOutput> {
    const active = AbortSignal.any([signal, AbortSignal.timeout(60000)])
    active.throwIfAborted()
    const { url, label: name } = chatGateway(this.gateway)
    try {
      const response = await this.fetcher(url, {
        method: 'POST', redirect: 'error', signal: active,
        headers: chatHeaders(this.gateway, this.key),
        body: JSON.stringify({ ...completionRequest(input, this.model),
          ...(this.gateway === 'openrouter' && { provider: { require_parameters: true, allow_fallbacks: false } }),
        }),
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`${name} ответил HTTP ${response.status}`)
      }
      const envelope = completionEnvelope.parse(JSON.parse(await readLimitedText(response, 256000)))
      active.throwIfAborted()
      const choice = envelope.choices[0]
      if (choice.finish_reason !== 'stop') throw new HealthError(`${name} вернул незавершённый ответ спортивной модели.`, 502)
      return { text: choice.message.content, model: envelope.model || this.model, promptTokens: envelope.usage?.prompt_tokens ?? null,
        completionTokens: envelope.usage?.completion_tokens ?? null, executionMs: null, delayMs: null }
    } catch (error) {
      if (signal.aborted) throw new HealthError('Запрос отменён.', 408)
      throw healthChatError(active.aborted ? active.reason : error, this.gateway)
    }
  }
}
