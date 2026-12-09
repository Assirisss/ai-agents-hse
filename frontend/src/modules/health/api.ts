import type { CoachDraft, CoachEvent, CoachRequest, CoachStep } from '../../../../shared/health-agent'
import { workspaceProfile } from '../../lib/profile'
import type { HealthAiInput, HealthAiReply, HealthCapabilities, HealthCollection, HealthSettings, HealthState } from '../../../../shared/health'
const base = '/api/sport'
const url = (path: string) => `${base}${path}${path.includes('?') ? '&' : '?'}profileId=${workspaceProfile()}`
async function request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  try { response = await fetch(url(path), { method, signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }) }
  catch (error) { if (signal?.aborted) throw error; throw new Error('Сервер недоступен. Проверьте подключение и запуск backend.') }
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) throw new Error(data?.error || 'Не удалось выполнить запрос. Попробуйте ещё раз.')
  return data as T
}
export const healthApi = {
  state: (signal?: AbortSignal) => request<HealthState>('/state', 'GET', undefined, signal),
  save: <T>(kind: HealthCollection, body: unknown, id?: string) => request<T>(`/${kind}${id ? `/${encodeURIComponent(id)}` : ''}`, id ? 'PUT' : 'POST', body),
  remove: (kind: HealthCollection, id: string) => request(`/${kind}/${encodeURIComponent(id)}`, 'DELETE'),
  settings: (value: HealthSettings) => request<HealthSettings>('/settings', 'PUT', value),
  capabilities: (signal?: AbortSignal) => request<HealthCapabilities>('/capabilities', 'GET', undefined, signal),
  assistant: (input: HealthAiInput, signal: AbortSignal) => { const { operation, ...body } = input; return request<HealthAiReply>(`/assistant/${operation}`, 'POST', body, signal) },
  photo: (id: string, version: string | null) => url(`/meals/${encodeURIComponent(id)}/photo?v=${encodeURIComponent(version ?? '')}`),
  draft: (id: string, signal?: AbortSignal) => request<CoachDraft>(`/agent/drafts/${encodeURIComponent(id)}`, 'GET', undefined, signal),
  confirmDraft: (id: string, body: unknown) => request(`/agent/drafts/${encodeURIComponent(id)}/confirm`, 'POST', body),
}

export async function chatWithCoach(input: CoachRequest, signal: AbortSignal, onProgress: (step: CoachStep) => void) {
  const response = await fetch(url('/agent/chat/stream'), { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: JSON.stringify(input) })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error || 'Тренер недоступен. Проверьте подключение.')
  }
  if (!response.body) throw new Error('Сервер не открыл поток ответа.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new Error('Связь прервалась до получения ответа.')
      const lines = (pending + value).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        const event = JSON.parse(line) as CoachEvent
        if (event.type === 'result') return event.reply
        if (event.type === 'error') throw new Error(event.error)
        if (event.type === 'progress') onProgress(event.step)
      }
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
}
