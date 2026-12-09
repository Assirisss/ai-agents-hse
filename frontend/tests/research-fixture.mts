// Same-origin UI and real HTTP routes, with an in-memory database and a controllable web connector.
import { createApp } from '../../backend/src/app.js'
import { KnowledgeStore } from '../../backend/src/research/knowledge/store.js'
import { ResearchMemory } from '../../backend/src/research/memory.js'
import { ResearchService } from '../../backend/src/research/service.js'
import { requestSchema } from '../../backend/src/research/schema.js'

const knowledge = new KnowledgeStore(':memory:')
const memory = new ResearchMemory(knowledge.db)
const gate = Promise.withResolvers<void>()
let cancelled = false
const quote = 'Архив хранится семь дней.'
const source = { id: 'web-archive', kind: 'web' as const, title: 'Регламент архива', url: 'https://example.org/archive',
  read: true, snippet: 'Вступление к регламенту.', text: 'Вступление к регламенту. ' + quote }
const service = new ResearchService(knowledge, { modules: [], external: [{ kind: 'web', available: () => true,
  async search(q, _opts, signal) {
    if (q.includes('сбой')) throw new Error('Источник временно недоступен.')
    if (q.includes('остановку')) {
      await new Promise<void>(resolve => signal.addEventListener('abort', () => { cancelled = true; resolve() }, { once: true }))
    } else await gate.promise
    signal.throwIfAborted()
    return [source]
  },
}] })
const app = createApp(undefined, { research: service })
const original = requestSchema.parse({ question: 'Закрытый архив', sources: ['knowledge'], depth: 'quick', allowPrivateToModel: true, output: 'facts', saveToKnowledge: 'ask' })
const privateStudy = await service.research(original)
for (let i = 0; i < 31; i++) await service.research({ question: 'Запись архива ' + i, sources: [], depth: 'quick' })
const request = requestSchema.parse({ question: 'Срок хранения документов', sources: ['web'], saveToKnowledge: 'ask', allowPrivateToModel: false })
const parent = { ...privateStudy, researchId: crypto.randomUUID(), createdAt: new Date().toISOString(), question: request.question,
  sources: [source], answer: '**Срок хранения.** ' + quote + ' [web-archive]\n\n| Документ | Дни |\n| --- | --- |\n| Архив | 7 |',
  claims: [{ text: quote, sourceIds: [source.id], support: 'excerpt' as const, quotes: [{ sourceId: source.id, quote }] }],
  knowledgeSuggestions: [{ sourceId: source.id, note: 'Содержит сроки хранения.' }], gaps: ['Один первоисточник.'], status: 'limited' as const,
  trace: [{ runId: privateStudy.researchId, caller: 'api', tool: 'read_source', label: 'Читаю example.org', status: 'error' as const, durationMs: 20, summary: 'Истекло время ожидания' }] }
memory.save({ request, result: parent, hits: [source] })
const url = await app.listen({ port: 0, host: '127.0.0.1' })
process.send?.({ url, privateId: privateStudy.researchId, parentId: parent.researchId })
process.on('message', message => {
  if (message === 'release') gate.resolve()
  if (message === 'cancelled') process.send?.({ cancelled })
})
process.on('disconnect', () => { gate.resolve(); void app.close() })
