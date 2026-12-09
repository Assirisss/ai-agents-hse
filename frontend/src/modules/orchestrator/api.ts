import type {
  Briefing, OrchestratorAskRequest, OrchestratorReply, OrchestratorSettings, OrchestratorStreamEvent,
} from '../../../../shared/orchestrator'
import { workspaceProfile } from '../../lib/profile'

export type ProgressStep = Extract<OrchestratorStreamEvent, { type: 'progress' }>['step']

export function errorText(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message : 'Не удалось связаться с ассистентом. Попробуйте ещё раз.'
}

async function request(path: string, init: RequestInit) {
  const response = await fetch(`/api/orchestrator/${path}${path.includes('?') ? '&' : '?'}profileId=${workspaceProfile()}`, init)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error || `Не удалось выполнить запрос (HTTP ${response.status}).`)
  }
  return response
}

async function json<T>(path: string, init: RequestInit): Promise<T> {
  const response = await request(path, init)
  const body = await response.json().catch(() => null)
  if (body === null) throw new Error('Сервер вернул некорректный ответ.')
  return body as T
}

export const getBriefing = (signal: AbortSignal, fresh = false) => json<Briefing>(fresh ? 'briefing?fresh=1' : 'briefing', { signal })
export const insightFeedback = (id: string, fingerprint: string, action: 'dismiss' | 'snooze') =>
  json<{ saved: true }>('insights/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, fingerprint, action }) })
export const getSettings = (signal: AbortSignal) => json<OrchestratorSettings>('settings', { signal })
export const saveSettings = (settings: OrchestratorSettings, signal: AbortSignal) =>
  json<OrchestratorSettings>('settings', {
    method: 'PUT', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings),
  })

export async function ask(input: OrchestratorAskRequest, signal: AbortSignal, onProgress: (step: ProgressStep) => void): Promise<OrchestratorReply> {
  const response = await request('ask/stream', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
    body: JSON.stringify(input),
  })
  if (!response.body) throw new Error('Сервер не открыл поток ответа.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    while (true) {
      const chunk = await reader.read()
      pending += decoder.decode(chunk.value, { stream: !chunk.done })
      const lines = pending.split('\n')
      pending = chunk.done ? '' : lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        let event: OrchestratorStreamEvent
        try { event = JSON.parse(line) } catch { throw new Error('Не удалось прочитать ответ ассистента.') }
        if (event.type === 'progress') onProgress(event.step)
        else if (event.type === 'result') return event.reply
        else if (event.type === 'error') throw new Error(event.error)
      }
      if (chunk.done) throw new Error('Связь прервалась до получения ответа. Попробуйте ещё раз.')
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
