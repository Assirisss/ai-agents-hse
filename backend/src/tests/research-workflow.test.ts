import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ResearchService } from '../research/service.js'
import { createResearchTools } from '../research/tool.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { checkClaims } from '../research/evidence.js'
import { TrendMemory } from '../trends/memory.js'
import type { ResearchPlanner } from '../trends/planner.js'
import type { SourceConnector, SourceHit } from '../research/connectors/types.js'
import type { ResearchProgressEvent } from '../../../shared/research.js'

const doc = { filename: 'памятка.md', title: 'Срок архива', content: '# Архив\nАрхив хранится семь дней. Резервная копия создаётся ночью.' }
const hit: SourceHit = { id: 'article', kind: 'web', title: 'Архив', url: 'https://example.org/archive', snippet: 'Архив документов', read: false }
const noNetwork = { external: [] }
const finish = (id: string, quote: string) => ({ claims: [{ text: 'Архив хранится семь дней.', sourceIds: [id], quotes: [{ sourceId: id, quote }] }] })
test('claims reject unknown IDs, unrelated references, invented or case-modified quotations, and search snippets', () => {
  const source = { ...hit, text: 'Архив хранится семь дней.', read: true }
  assert.throws(() => checkClaims(finish('unknown', source.text).claims, [source]), /sourceId/)
  assert.throws(() => checkClaims(finish(hit.id, 'семь лет').claims, [source]), /Цитата/)
  assert.throws(() => checkClaims(finish(hit.id, 'архив хранится семь дней.').claims, [source]), /Цитата/)
  assert.throws(() => checkClaims(finish(hit.id, hit.snippet).claims, [hit]), /Цитата/)
  assert.doesNotThrow(() => checkClaims(finish(hit.id, 'семь дней').claims, [source]))
})
test('offline fallback returns literal quotes, a compact handoff, and followup searches the frozen evidence', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), noNetwork)
  t.after(() => service.close())
  const document = await service.upload(doc)
  const first = await service.research({ question: 'Сколько дней хранится архив?', caller: 'wardrobe', remember: false })
  assert.equal(first.status, 'completed')
  assert.equal(first.metrics.modelCalls, 0)
  assert.equal(first.confidence, 'medium')
  assert.ok(first.answer.includes('семь дней'))
  assert.ok(first.trace.every(s => s.caller === 'wardrobe' && s.runId === first.researchId))
  assert.equal(service.knowledge.db.prepare('SELECT COUNT(*) AS n FROM research_results').get()?.n, 0)
  service.knowledge.remove('default', document.id)
  assert.ok(service.getSource(first.researchId, first.sources[0].id).text.includes('копия'))
  const [research, get, follow] = createResearchTools(service)
  assert.equal(get.name, 'research_get_source')
  assert.deepEqual(research.inputSchema.required, ['question'])
  const second = await follow.execute({ researchId: first.researchId, question: 'Когда создаётся резервная копия?' })
  assert.ok('answer' in second && second.answer.includes('ночью'))
  assert.ok(!('trace' in second) && !('metrics' in second))
  const missing = await service.followup(first.researchId, 'Метеорит?')
  assert.equal(missing.status, 'limited')
  assert.ok(missing.metrics.searches > 0)
  assert.deepEqual(missing.claims, [])
})
test('fake planner plans, sees bounded excerpts, repairs a rejected quote and reports token usage', async t => {
  let finishes = 0
  let perRun = 0
  const planner: ResearchPlanner = { provider: 'openrouter', forRun() { perRun++; return this }, async next(messages, tools) {
    const input = JSON.parse(messages[1].content)
    let args: unknown
    if (tools[0].name === 'plan_research') { assert.deepEqual(Object.keys(input).sort(), ['feedback', 'question']); args = { questions: ['Архив'] } }
    else {
      assert.equal(tools[0].name, 'finish_research')
      if (finishes) assert.match(input.feedback, /Цитата/)
      args = finish(input.excerpts[0].sourceId, finishes++ ? 'Архив хранится семь дней.' : 'Поддельная цитата')
    }
    return { content: '', calls: [{ name: tools[0].name, arguments: JSON.stringify(args) }], usage: { promptTokens: 19, completionTokens: 3, costUsd: null } }
  } }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { ...noNetwork, planner })
  t.after(() => service.close())
  await service.upload(doc)
  const progress: ResearchProgressEvent[] = []
  const result = await service.research({ question: 'Архив?' }, { onProgress: s => progress.push(s) })
  assert.equal(perRun, 1)
  assert.equal(result.status, 'completed')
  assert.equal(finishes, 2)
  assert.equal(result.metrics.modelCalls, 3)
  assert.equal(result.metrics.promptTokens, 57)
  assert.deepEqual(progress.filter(p => p.status !== 'started').map(p => p.label), result.trace.map(s => s.label))
  assert.ok(progress.some(p => p.step === 'search' && p.status === 'started' && p.query))
  assert.equal(result.trace.filter(s => s.tool === 'finish_research' && s.status === 'error').length, 1)
})
test('public searches contain only pre-retrieval questions; private KB, trends profile, history and caller never reach external models when disabled', async t => {
  const secret = 'Код-СЕКРЕТ-973'
  const trends = new TrendMemory()
  trends.saveProfile('priv-user', { goals: [secret], interests: [secret] })
  trends.saveModuleContext('priv-user', { module: 'planning', source: 'test', facts: [secret] })
  const queries: string[] = []
  const payloads: string[] = []
  const planner: ResearchPlanner = { provider: 'runpod', async next(messages, tools) {
    payloads.push(JSON.stringify(messages))
    return { content: '', calls: [{ name: tools[0].name, arguments: { questions: ['Архив'] } }] }
  } }
  const web: SourceConnector = { kind: 'web', available: () => true, search: async q => { queries.push(q); return [] } }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { trends, planner, external: [web] })
  t.after(() => { service.close(); trends.close() })
  await service.upload({ ...doc, profileId: 'priv-user', content: 'Архив хранит ' + secret })
  const res = await service.research({ question: 'Архив', caller: 'private-caller', profileId: 'priv-user', sources: ['web', 'knowledge', 'memory'], allowPrivateToModel: false })
  assert.deepEqual(queries, ['Архив'])
  assert.ok(!payloads.join('').match(/СЕКРЕТ|priv-user|private-caller/))
  assert.ok(res.answer.includes(secret))
  assert.ok(res.trace.findIndex(s => s.tool === 'search_knowledge') < res.trace.findIndex(s => s.tool === 'search_web'))
})
test('CRAG offers authorized tools, blocks freeform queries after observation and stops after one refinement', async t => {
  const queries: string[] = []
  const offered: string[][] = []
  const service = new ResearchService(new KnowledgeStore(':memory:'), {
    external: [{ kind: 'news', available: () => true, search: async q => { queries.push(q); return [] } }],
    planner: { async next(_messages, tools) {
      offered.push(tools.map(t => t.name))
      return { content: '', calls: [{ name: tools[0].name, arguments: tools[0].name === 'plan_research' ? { questions: ['Затмение'] } : { queryIndex: 0, query: 'PRIVATE' } }] }
    } },
  })
  t.after(() => service.close())
  const res = await service.research({ question: 'Затмение', sources: ['news'] })
  assert.deepEqual(queries, ['Затмение'])
  assert.deepEqual(offered, [['plan_research'], ['search_news']])
  assert.equal(res.status, 'limited')
  assert.equal(res.trace.filter(s => s.tool === 'assess_evidence').length, 2)
  assert.ok(res.gaps.length)
})
test('unsuccessful repetition is memoized; quick never goes online and can cite cached pages', async t => {
  let searches = 0
  let reads = 0
  const web: SourceConnector = { kind: 'web', available: () => true, search: async q => { searches++; return q === 'архив' ? [hit] : [] },
    read: async item => { reads++; return { ...item, read: true, text: 'Архив хранится ровно одну неделю.' } } }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [web] })
  t.after(() => service.close())
  const input = { question: 'архив', sources: ['web'] }
  assert.equal((await service.research({ ...input, depth: 'quick' })).claims.length, 0)
  assert.equal(searches, 0)
  assert.equal((await service.research(input)).status, 'completed')
  assert.equal((await service.research({ ...input, depth: 'quick' })).status, 'completed')
  assert.equal(reads, 1)
  assert.equal(searches, 1)
  const empty = await service.research({ question: 'пусто', sources: ['web'] })
  assert.equal(empty.metrics.cachedCalls, 1)
  assert.equal(searches, 2)
})
test('persistent research and scoped historical recall survive reopening', async t => {
  const root = await mkdtemp(join(tmpdir(), 'research-mem-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'runs.sqlite')
  let service = new ResearchService(new KnowledgeStore(path), noNetwork)
  await service.upload({ ...doc, profileId: 'alice' })
  const persisted = await service.research({ question: 'Архив', profileId: 'alice' })
  const transient = await service.research({ question: 'Архив', profileId: 'alice', remember: false })
  service.close()
  service = new ResearchService(new KnowledgeStore(path), noNetwork)
  t.after(() => service.close())
  assert.throws(() => service.getResult(transient.researchId, 'alice'))
  assert.throws(() => service.getResult(persisted.researchId, 'bob'))
  assert.equal(service.getResult(persisted.researchId, 'alice').answer, persisted.answer)
  const memory = await service.research({ question: 'Архив', profileId: 'alice', sources: ['memory'] })
  assert.ok(memory.sources.some(h => h.id === 'memory-' + persisted.researchId))
  assert.equal(memory.confidence, 'low')
  const foreign = await service.research({ question: 'Архив', profileId: 'bob' })
  assert.deepEqual(foreign.sources, [])
})
test('concurrent limit and cancellation release slots even for a hung connector', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [
    { kind: 'news', available: () => true, search: async () => new Promise(() => {}) },
  ] })
  t.after(() => service.close())
  const controller = new AbortController()
  const input = { question: 'Прогноз', sources: ['news'] }
  const tasks = Array.from({ length: 3 }, () => service.research(input, { signal: controller.signal }))
  await assert.rejects(service.research(input), /Три исследования/)
  controller.abort()
  assert.ok((await Promise.allSettled(tasks)).every(r => r.status === 'rejected'))
  assert.equal(service.knowledge.db.prepare('SELECT count(*) AS n FROM research_results').get()?.n, 0)
  await service.research({ ...input, sources: [] })
})
test('question-only multi-query uses both subquestions; Ollama may read private evidence only in a local session', async t => {
  const { OllamaPlanner } = await import('../trends/planner.js')
  const requests: string[] = []
  const planner = new OllamaPlanner('local-model', 'http://127.0.0.1:11434', async (_url, init) => {
    assert.equal(init?.redirect, 'error')
    const payload = JSON.parse(String(init?.body))
    requests.push(payload.messages[1].content)
    const tool = payload.tools[0].function.name
    const args = tool === 'plan_research' ? { questions: ['Архив', 'Копия'] } : finish(JSON.parse(requests.at(-1)!).excerpts[0].sourceId, 'Архив хранится семь дней.')
    return Response.json({ message: { tool_calls: [{ function: { name: tool, arguments: args } }] } })
  })
  assert.equal(new OllamaPlanner('remote', 'https://remote.example').localSession(), undefined)
  const service = new ResearchService(new KnowledgeStore(':memory:'), { planner, external: [] })
  t.after(() => service.close())
  await service.upload(doc)
  const result = await service.research({ question: 'Как хранятся архив и копия?', sources: ['knowledge'], allowPrivateToModel: false })
  assert.equal(result.metrics.searches, 3)
  assert.ok(requests.at(-1)!.includes('Архив хранится семь дней.'))
  assert.equal(result.status, 'completed')
})
test('a failed queued planner falls back without resubmitting the job', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [],
    planner: { provider: 'runpod', async next() { throw new Error('HTTP 503') } } })
  t.after(() => service.close())
  await service.upload(doc)
  const result = await service.research({ question: 'Архив' })
  assert.equal(result.metrics.modelCalls, 1)
  assert.equal(result.status, 'limited')
  assert.ok(result.claims.length)
})

test('offline answers cite clean sentences for each question and report the threshold from Markdown', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), noNetwork)
  t.after(() => service.close())
  await service.upload({ filename: 'trends.md', content: [
    '# Порог роста для сигнала тренда',
    '| Первичный источник | Какой порог роста нужен для сигнала тренда? |',
    'ts`; незнакомая тема может иметь обзор материалов без отдельного сигнала роста.',
    '```ts', 'const threshold = "Порог роста для сигнала тренда 999%";', '```',
    '- роста упоминаний минимум на 50%: `(текущее / предыдущее - 1) × 100%`.',
    'Рост — 10%.',
  ].join('\n') })
  await service.upload({ filename: 'sample.md', content: 'Для сравнения необходимы как минимум два независимых издателя.' })
  const result = await service.research({ question: 'Какой порог роста нужен для сигнала тренда?', sources: ['knowledge'] })
  assert.match(result.answer, /50%/)
  assert.doesNotMatch(result.answer, /\||`|999%|10%|незнакомая/)
  const combined = await service.research({ question: 'Какой порог роста нужен для сигнала тренда и сколько независимых издателей необходимо?', sources: ['knowledge'] })
  assert.match(combined.answer, /50%/)
  assert.match(combined.answer, /два независимых издателя/)
  assert.equal(combined.confidence, 'medium')
})

test('finish_research returns a valid example after a missing claims field and accepts the repair', async t => {
  let finishes = 0
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [], planner: {
    async next(messages, tools) {
      const name = tools[0].name
      const ctx = JSON.parse(messages[1].content)
      let args
      if (name === 'plan_research') args = { questions: ['Архив'] }
      else if (++finishes === 1) args = { answer: 'Готово' }
      else {
        assert.match(ctx.feedback, /обязательным массивом claims/)
        args = JSON.parse(ctx.feedback.split('Пример аргументов: ')[1])
      }
      return { content: '', calls: [{ name, arguments: args }] }
    },
  } })
  t.after(() => service.close())
  await service.upload(doc)
  const result = await service.research({ question: 'Архив?' })
  assert.equal(result.metrics.modelCalls, 3)
  assert.equal(finishes, 2)
  assert.equal(result.status, 'completed')
  assert.deepEqual(result.trace.filter(t => t.tool === 'finish_research').map(t => t.status), ['error', 'ok'])
})

test('high confidence requires a verified model finish and keyword coverage in read quotes for each clause', async () => {
  const { confidence } = await import('../research/evidence.js')
  const hits: SourceHit[] = ['Порог роста составляет пятьдесят процентов.', 'Необходимы два независимых издателя.'].map((text, i) =>
    ({ id: String(i), documentId: String(i), kind: 'knowledge', title: 'Сигналы', text, snippet: text, read: true }))
  const claims = hits.map(h => ({ text: h.text!, sourceIds: [h.id], quotes: [{ sourceId: h.id, quote: h.text! }] }))
  const question = 'Какой порог роста и сколько независимых издателей?'
  assert.equal(confidence(claims, hits, [], question, true), 'high')
  assert.equal(confidence(claims, hits, [], question, false), 'medium')
  assert.equal(confidence(claims, hits, [], question + ' Где опубликован регламент?', true), 'medium')
})

test('without an explicit mode the question decides between answer and trends', async () => {
  const { requestSchema, detectMode } = await import('../research/schema.js')
  for (const q of ['Какие тренды в ИИ для образования?', 'Пройдись по трендам мужского стиля', 'emerging fintech trends'])
    assert.equal(detectMode(q), 'trends', q)
  for (const q of ['Что нового в науке о сне?', 'Последние новости про OpenAI', "What's new in battery tech?", 'What are emerging markets?', 'Как менялись мои расходы?', 'Что такое Reciprocal Rank Fusion?', 'Сколько стоит API веб-поиска?'])
    assert.equal(detectMode(q), 'answer', q)
  const trends = requestSchema.parse({ question: 'Тренды в личных финансах', windowDays: 14 })
  assert.equal(trends.mode, 'trends'); assert.equal(trends.windowDays, 14)
  // The site always sends its window; it is dropped once the question turns out not to be about trends.
  const answer = requestSchema.parse({ question: 'Что такое RRF?', windowDays: 14 })
  assert.equal(answer.mode, 'answer'); assert.equal(answer.windowDays, undefined)
  assert.equal(requestSchema.parse({ question: 'Тренды в ИИ', mode: 'answer' }).mode, 'answer')
  assert.throws(() => requestSchema.parse({ question: 'x', mode: 'answer', windowDays: 3 }))
})
