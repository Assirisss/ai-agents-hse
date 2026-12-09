import { z } from 'zod'
import type { ResearchResult } from '../../../shared/research.js'
import type { ResearchService, ToolScope } from './service.js'
import { requestFields, sourceRef, followupRef, saveDocumentSchema, saveSourceSchema } from './schema.js'

function handoff(result: ResearchResult) {
  const cited = new Set(result.claims.flatMap(c => c.sourceIds))
  const sources = cited.size ? result.sources.filter(s => cited.has(s.id)) : result.sources.slice(0, 3)
  return { researchId: result.researchId, question: result.question, mode: result.mode, createdAt: result.createdAt,
    ...(result.knowledgeSuggestions && { knowledgeSuggestions: result.knowledgeSuggestions }), ...(result.trends && { trends: result.trends }), status: result.status, answer: result.answer, claims: result.claims,
    sources: sources.map(({ snippet: _snippet, passages: _passages, graphEdges: _edges, evidenceRefs: _inputs, ...ref }) => ref),
    gaps: result.gaps, confidence: result.confidence, stopReason: result.stopReason }
}
const scopedRequest = requestFields.omit({ profileId: true, caller: true })
const scopedSource = sourceRef.omit({ profileId: true })
const scopedFollowup = followupRef.omit({ profileId: true })

export function createSaveTools(service: Pick<ResearchService, 'saveDocument' | 'saveSource'>, scope: ToolScope, signal?: AbortSignal) {
  return [
    { name: 'research_save_document', description: 'Сохранить текст как локальный документ агента в базе знаний профиля. До 200 КиБ.',
      inputSchema: z.toJSONSchema(saveDocumentSchema, { io: 'input' }), execute: (input: unknown) => service.saveDocument(input, scope, signal) },
    { name: 'research_save_source', description: 'Сохранить прочитанный внешний первоисточник по идентификаторам из завершённого исследования.',
      inputSchema: z.toJSONSchema(saveSourceSchema, { io: 'input' }), execute: (input: unknown) => service.saveSource(input, scope, false, signal) },
  ]
}

export function createResearchTools(service: ResearchService, scope: ToolScope = { profileId: 'default', caller: 'research_tool' }) {
  return [
    { name: 'research', description: 'Исследовать вопрос с цитатами или найти тренды. mode можно не указывать: вопросы о трендах сами идут в mode=trends (RSS, windowDays от 1 до 30, рост считает код), остальные в mode=answer. Дополнительные источники укажите явно. Возвращает основания и причину остановки.',
      inputSchema: z.toJSONSchema(scopedRequest, { io: 'input' }), execute: async (input: unknown) => handoff(await service.research({ ...scopedRequest.parse(input), ...scope })) },
    { name: 'research_get_source', description: 'Вернуть сохранённый текст по researchId, sourceId и профилю исходного запроса.',
      inputSchema: z.toJSONSchema(scopedSource, { io: 'input' }), execute: async (input: unknown) => {
        const r = scopedSource.parse(input)
        return service.getSource(r.researchId, r.sourceId, scope.profileId)
      } },
    { name: 'research_followup', description: 'Ответить на новый вопрос по снимку, при необходимости повторить поиск в разрешённых источниках.',
      inputSchema: z.toJSONSchema(scopedFollowup, { io: 'input' }), execute: async (input: unknown) => {
        const r = scopedFollowup.parse(input)
        return handoff(await service.followup(r.researchId, r.question, scope.profileId, { allowPrivateToModel: r.allowPrivateToModel, sources: r.sources }))
      } },
    ...createSaveTools(service, scope),
  ]
}
