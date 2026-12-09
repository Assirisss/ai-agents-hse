import type { TrendProfile } from '../../../../shared/trends'
import type { ResearchHistoryItem, ResearchProgressEvent, ResearchRequest, ResearchResult, SourceSelection } from '../../../../shared/research'
import { workspaceProfile } from '../../lib/profile'

export type Domain = NonNullable<ResearchRequest['domain']>
export interface Capabilities {
  sources: (SourceSelection | 'wikipedia')[]
  planner: string | null
  retrieval: { dense: 'cold' | 'ready' | 'unavailable' | 'disabled'; model: string | null }
}
export interface KnowledgeDocument { id: string; domain: Domain; title: string; updatedAt: string }
export interface GraphStats { entities: number; edges: number; communities: number; sources: number }
export interface Entity { id: string; name: string; domain: Domain }

export const documentsPath = '/knowledge/documents'
export const maxUploadBytes = 2 * 1024 * 1024
export const sizeError = 'Запрос с документом превышает 2 МиБ. Разделите файл на части.'
export const formatError = 'Выберите PDF, DOCX, MD, TXT, HTML, JSON или CSV.'
export const profilePath = (path: string, params: Record<string, string> = {}) =>
  path + '?' + new URLSearchParams({ ...params, profileId: workspaceProfile() })
export const resultPath = (id: string) => '/' + encodeURIComponent(id)

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  return fetchJson<T>('/api/research' + path, options)
}

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function fetchJson<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options)
  return readJson<T>(response, path)
}

async function readJson<T>(response: Response, path: string): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (path.endsWith(documentsPath) && response.status === 415) throw new Error(formatError)
    if (path.endsWith(documentsPath) && response.status === 413 && !body?.error) throw new Error(sizeError)
    throw new HttpError(response.status, typeof body?.error === 'string' ? body.error : 'Сервис недоступен (HTTP ' + response.status + ').')
  }
  if (response.status === 204) return undefined as T
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Сервис исследований вернул неожиданный ответ.')
  return response.json() as Promise<T>
}

function post<T>(path: string, data: object, signal?: AbortSignal) {
  const body = JSON.stringify({ ...data, profileId: workspaceProfile() })
  return request<T>(path, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body })
}

type Frame = { type: 'progress'; event: ResearchProgressEvent } | { type: 'result'; result: ResearchResult } | { type: 'error'; message: string }
export async function streamResearch(path: string, data: object, signal: AbortSignal, update: (event: ResearchProgressEvent) => void) {
  const response = await fetch('/api/research' + path, { method: 'POST', signal,
    headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, profileId: workspaceProfile() }) })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson')) return readJson<ResearchResult>(response, path)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += value ?? ''
      const lines = buffer.split('\n')
      buffer = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        const frame: Frame = JSON.parse(line)
        if (frame.type === 'error') throw new Error(frame.message)
        if (frame.type === 'result') return frame.result
        if (frame.type === 'progress') update(frame.event)
      }
      if (done) throw new Error('Соединение прервалось до получения ответа.')
    }
  } finally { await reader.cancel().catch(() => {}) }
}
export interface Snapshot { request?: ResearchRequest; result: ResearchResult }
export async function snapshot(id: string, signal: AbortSignal): Promise<Snapshot> {
  try { return await request<Snapshot>(profilePath(resultPath(id) + '/snapshot'), { signal }) }
  catch (e) {
    if (!(e instanceof HttpError && e.status === 404)) throw e
    return { result: await request<ResearchResult>(profilePath(resultPath(id)), { signal }) }
  }
}
export const exportReport = (id: string) => request<{ markdown: string }>(profilePath(resultPath(id) + '/markdown'))
export const saveAnswer = (id: string) => post<{ deduplicated: boolean }>(resultPath(id) + '/answer/save', {})
export const saveSource = (id: string, sourceId: string, note?: string) =>
  post<{ deduplicated: boolean }>(resultPath(id) + '/sources/' + encodeURIComponent(sourceId) + '/save', { note })

export async function upload(file: File, domain: Domain) {
  const binary = /\.(pdf|docx)$/i.test(file.name)
  const content = binary ? { contentBase64: await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'))
    reader.readAsDataURL(file)
  }) } : { content: await file.text() }
  return post<{ deduplicated: boolean }>(documentsPath, { filename: file.name, domain, ...content })
}
export const removeDocument = (id: string) => request<void>(profilePath(documentsPath + '/' + encodeURIComponent(id)), { method: 'DELETE' })
export const rebuildGraph = () => post<GraphStats>('/graph/rebuild', {})
export function errorMessage(error: unknown) {
  if (error instanceof TypeError) return 'Нет связи с сервисом исследований. Проверьте подключение и повторите попытку.'
  return error instanceof Error ? error.message : 'Не удалось выполнить запрос.'
}

export type ProfileValues = Omit<TrendProfile, 'id' | 'updatedAt'>
export async function interestProfile(signal?: AbortSignal, values?: ProfileValues) {
  const options: RequestInit = values
    ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values), signal }
    : { signal }
  try {
    return await request<TrendProfile>(profilePath('/profile'), options)
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 404)) throw error
    return fetchJson<TrendProfile>('/api/trends/profiles/' + encodeURIComponent(workspaceProfile()), options)
  }
}

const historyKey = () => 'research.history.v1.' + workspaceProfile()
export function localHistory(): ResearchHistoryItem[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(historyKey()) || '[]')
    return Array.isArray(items) ? items.filter(item => item && typeof item.researchId === 'string' && typeof item.question === 'string' && typeof item.createdAt === 'string') : []
  } catch { return [] }
}

export function cacheHistory(items: ResearchHistoryItem[]) {
  try {
    localStorage.setItem(historyKey(), JSON.stringify(items.slice(0, 30).map(({ researchId, question, mode, status, createdAt }) =>
      ({ researchId, question, mode, status, createdAt }))))
  } catch { /* The thread remains usable when browser storage is unavailable. */ }
}

// A server can expose the history list before it supports DELETE.
function locallyRemoved(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(historyKey() + '.removed') || '[]')
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
  } catch { return [] }
}

export async function history(signal: AbortSignal) {
  try {
    const items = await request<ResearchHistoryItem[]>(profilePath('/history'), { signal })
    const hidden = new Set(locallyRemoved())
    return items.filter(item => !hidden.has(item.researchId))
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 404)) throw error
    return localHistory()
  }
}

export type HistoryPage = { items: ResearchHistoryItem[]; hasMore: boolean }
export async function historyPage(q: string, offset: number, limit: number, signal: AbortSignal): Promise<HistoryPage> {
  const hidden = new Set(locallyRemoved())
  try {
    const page = await request<HistoryPage | ResearchHistoryItem[]>(profilePath('/history', { q, offset: String(offset), limit: String(limit) }), { signal })
    if (!Array.isArray(page)) return { ...page, items: page.items.filter(item => !hidden.has(item.researchId)) }
  } catch (e) { if (!(e instanceof HttpError && [400, 404].includes(e.status))) throw e }
  const items = (await history(signal)).filter(item => !hidden.has(item.researchId) && item.question.toLowerCase().includes(q.toLowerCase()))
  return { items: items.slice(offset, offset + limit), hasMore: items.length > offset + limit }
}

export async function deleteResult(id: string) {
  try {
    await request<void>(profilePath(resultPath(id)), { method: 'DELETE' })
    return 'Исследование удалено с сервера.'
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 404)) throw error
    try {
      const ids = new Set([...locallyRemoved(), id])
      localStorage.setItem(historyKey() + '.removed', JSON.stringify([...ids]))
      return 'Скрыто только на этом устройстве. Удаление с сервера не подтверждено.'
    } catch { return 'Скрыто до обновления страницы. Удаление с сервера не подтверждено.' }
  }
}

export function availableSource(id: SourceSelection, capabilities?: Capabilities) {
  return !!(capabilities?.sources.includes(id) || (id === 'web' && capabilities?.sources.includes('wikipedia')))
}

