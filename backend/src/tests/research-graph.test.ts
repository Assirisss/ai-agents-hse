import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../app.js'
import { clock, demoModules, documents } from '../evals/research-graph-fixture.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { ResearchService } from '../research/service.js'
import { createSectionResearchTool } from '../research/section-tool.js'
import { createResearchTools } from '../research/tool.js'
import { createPlanningResearchTools, createPlanningTools } from '../planning/tool.js'
import { PlanningService } from '../planning/service.js'
import { graphSearchSchema, moduleSearchSchema } from '../research/schema.js'
import { moduleSources } from '../research/connectors/modules.js'
import type { ResearchPlanner } from '../trends/planner.js'

async function fixture(t: TestContext, deps: ConstructorParameters<typeof ResearchService>[1] = {}) {
  const data = await demoModules()
  const kb = new KnowledgeStore(':memory:')
  const service = new ResearchService(kb, { modules: data.modules, now: clock, external: [], ...deps })
  t.after(() => { service.close(); data.close() })
  for (const [id, domain, title, content] of documents) await service.upload({ filename: id + '.md', profileId: 'demo', domain, title, content })
  await service.graphSync.rebuild('demo')
  return { ...data, service, graph: kb.graph, db: kb.db }
}
test('read-only adapters build typed, resolvable edges; stable communities, separate records and scoped aliases', async t => {
  const { graph, db, finance, service } = await fixture(t)
  const communities = () => db.prepare('SELECT id,memberIds,summary,summaryModel FROM communities WHERE profileId=? ORDER BY id').all('demo')
  const before = communities()
  assert.ok(before.length > 2)
  const projects = graph.entities('demo', 'ЕЛКА').filter(e => e.type === 'project')
  assert.equal(projects.length, 1)
  assert.ok(projects[0].aliases.some(a => a.includes('Ёлка')))
  assert.equal(graph.entities('demo', 'Север', 'finance').filter(e => e.type === 'expense').length, 3)
  assert.ok(graph.entities('demo', 'Север', 'planning').length === 0)
  const edges = db.prepare('SELECT * FROM edges WHERE profileId=?').all('demo')
  for (const name of ['part_of', 'at', 'budget', 'account', 'category', 'includes', 'on_date']) assert.ok(edges.some(e => e.relation === name), name)
  const refs = edges.map(e => String(e.evidenceRef)).concat(db.prepare('SELECT sourceRef FROM entities WHERE profileId=?').all('demo').map(n => String(n.sourceRef)))
  assert.equal(graph.evidence('demo', refs).length, new Set(refs).size)
  assert.deepEqual(graph.evidence('other', refs), [])
  await service.graphSync.rebuild('demo')
  assert.deepEqual(communities(), before)
  await service.graphSync.rebuild('other')
  assert.deepEqual(await finance.profiles(), ['demo'])
  assert.deepEqual(graph.stats('other'), { entities: 0, edges: 0, communities: 0, sources: 0 })
  assert.deepEqual(graph.global('other', 'Обзор').partials, [])
  const kb = service.knowledge
  await kb.index({ profileId: 'demo', domain: 'all', origin: 'ai', filename: 'ai.md', title: 'Словарь', content: 'Тема: ИИ\nТема: искусственный интеллект' })
  const alias = graph.entities('demo', 'AI').filter(n => n.type === 'topic')
  assert.equal(alias.length, 1)
  assert.ok(alias[0].aliases.includes('искусственный интеллект'))
})
test('local two-hop traversal returns supporting records and global answers reduce scoped community summaries', async t => {
  const { graph, service } = await fixture(t)
  const local = graph.local('demo', 'Выпустить каталог', 'planning')
  assert.ok(local.edges.some(e => e.relation === 'part_of'))
  assert.ok(local.hits.some(h => h.id === 'module:planning:task:stand')) // sibling via project
  for (const edge of local.edges) assert.ok(local.hits.some(h => h.id === edge.evidenceRef))
  const run = await service.research({ profileId: 'demo', sources: ['graph'], question: 'Выпустить каталог?', depth: 'quick' })
  assert.ok(run.sources.some(s => s.graphEdges?.some(e => e.relation === 'part_of')))
  const global = await service.research({ profileId: 'demo', sources: ['graph'], question: 'Какие основные темы в моих заметках о финансах?', depth: 'quick' })
  assert.equal(global.status, 'completed')
  assert.match(global.answer, /Резерв|Логистика|Облигации/iu)
  assert.doesNotMatch(global.answer, /Тяга блока|Просрочен/iu)
  assert.ok(global.claims.length > 1)
  const [, getSource] = createResearchTools(service, { profileId: 'demo', caller: 'test' })
  for (const claim of global.claims) {
    const args = { profileId: 'demo', researchId: global.researchId }
    const source = service.getSource(args.researchId, claim.sourceIds[0], 'demo')
    assert.ok(source.text.includes(claim.quotes[0].quote))
    for (const id of source.evidenceRefs!) {
      const primary = await getSource.execute({ researchId: args.researchId, sourceId: id })
      assert.ok('text' in primary && primary.text)
    }
    assert.throws(() => service.getSource(args.researchId, source.id, 'other'), /профил/)
  }
})
test('named aggregates use live records, integer money, month boundaries and real deadlines; missing filters abstain', async t => {
  const { service, finance, planning } = await fixture(t)
  const ask = (question: string, sources = ['modules', 'graph']) => service.research({ profileId: 'demo', sources, question, depth: 'quick' })
  const first = await ask('Сколько потратил на продукты в ноябре?')
  assert.equal(first.status, 'completed')
  const result = first.sources.find(s => s.aggregate)!
  assert.deepEqual(result.aggregate, { name: 'expense_total', value: 55625, unit: 'kopecks' })
  assert.deepEqual(result.evidenceRefs, ['module:finance:expense:a', 'module:finance:expense:b'])
  assert.match(first.answer, /556,25 ₽/)
  assert.equal(first.metrics.searches, 1)
  assert.ok(first.trace.some(s => s.tool === 'query_module'))
  assert.match(service.getSource(first.researchId, result.evidenceRefs![0], 'demo').text, /240\.50 RUB/)
  await finance.transact('demo', data => { data.operations[0].amount = 5000 })
  assert.match((await ask('Сколько потратил на продукты в ноябре?')).answer, /365,75 ₽/)
  assert.match(service.getSource(first.researchId, result.id, 'demo').text, /556,25 ₽/)
  const transport = await service.followup(first.researchId, 'Сколько потратил на транспорт в ноябре?', 'demo')
  assert.ok(transport.metrics.searches > 0)
  assert.equal(transport.claims[0]?.support, 'computed')
  const overdue = await ask('Какие задачи проекта Елка просрочены?')
  assert.match(overdue.answer, /Согласовать стенд/)
  assert.doesNotMatch(overdue.answer, /Выпустить каталог|Проверить образец/)
  const task = planning.tasks('demo').find(t => t.id === 'stand')!
  planning.saveTask('demo', { ...task, status: 'done' })
  assert.equal((await ask('Какие задачи проекта Елка просрочены?')).sources[0].aggregate?.value, 0)
  assert.equal((await ask('Сколько тренировок в ноябре?')).sources[0].aggregate?.value, 2)
  const groceries = await ask('Сколько потратил на продукты в сентябре?')
  assert.equal(groceries.sources[0].aggregate?.value, 0)
  // Plain wording, no ISO periods: «Расходы по категории «продукты» за сентябрь 2026 не записаны.»
  assert.match(groceries.answer, /за сентябрь \d{4} не записаны/)
  assert.match((await ask('Сколько тренировок в ноябре?')).answer, /Тренировок за ноябрь \d{4}: 2/)
  assert.match((await ask('Какие задачи проекта Елка просрочены?')).answer, /Просроченных задач в проекте «.+» нет \(на \d+ \p{L}+ \d{4}\)/u)
  for (const question of ['Сколько потратил на неизвестную категорию в ноябре?', 'Сколько потратил вчера?', 'Какие просроченные задачи с приоритетом 3?']) {
    assert.deepEqual((await ask(question)).claims, [])
  }
  assert.deepEqual((await ask('Сколько потратил в ноябре?', ['knowledge', 'graph'])).claims, [])
  assert.equal(moduleSearchSchema.safeParse({ module: 'finance', aggregate: 'SELECT *', queryIndex: 0 }).success, false)
  assert.equal(graphSearchSchema.safeParse({ mode: 'global', queryIndex: 0, sql: '...' }).success, false)
})
test('private module and graph material never enters a public query or a forbidden external model, including followup', async t => {
  const sent: string[] = [], queries: string[] = []
  const planner: ResearchPlanner = { provider: 'openrouter', async next(messages, tools) {
    sent.push(JSON.stringify(messages))
    return { content: '', calls: [{ name: tools[0].name, arguments: { questions: ['Согласовать'] } }] }
  } }
  const { service, planning } = await fixture(t, { planner, external: [{ kind: 'news', available: () => true, search: async q => { queries.push(q); return [] } }] })
  const privateText = 'СЕКРЕТ_7743'
  planning.saveTask('demo', { ...planning.tasks('demo')[0], id: 'secret', title: 'Согласовать ' + privateText })
  await service.graphSync.rebuild('demo')
  for (const kind of ['graph', 'modules']) {
    const run = await service.research({ profileId: 'demo', question: 'Согласовать', sources: [kind, 'news'], allowPrivateToModel: false })
    assert.ok(JSON.stringify(run.sources).includes(privateText))
    await service.followup(run.researchId, 'Согласовать', 'demo')
    assert.ok(!run.trace.some(s => s.tool === 'model_finish'))
  }
  assert.deepEqual(queries, ['Согласовать'])
  assert.ok(sent.length > 0)
  assert.ok(!sent.join('').includes(privateText))
})
test('optional extraction rejects hallucinated entities and unsupported edges; only localSession handles private chunks and summaries', async t => {
  const kb = new KnowledgeStore(':memory:')
  const local: ResearchPlanner = { provider: 'ollama', async next(messages, tools) {
    const name = tools[0].name
    const args = name === 'extract_graph' ? { entities: ['Ирина', 'Маяк', 'Фантом'].map(n => ({ name: n, type: 'person' })),
      edges: [{ from: 'Ирина', to: 'Маяк', relation: 'related_to', quote: 'Ирина изучает Маяк' }, { from: 'Ирина', to: 'Маяк', relation: 'at', quote: 'нет цитаты' }] }
      : { summary: 'Сообщество связано с изучением Маяка.', sourceId: JSON.parse(messages[1].content).excerpts[0].id, quote: 'Ирина изучает Маяк' }
    return { model: 'fixture-local', content: '', calls: [{ name, arguments: args }] }
  } }
  const external: ResearchPlanner = { provider: 'openrouter', next: async () => assert.fail('private export'), localSession: () => local }
  const service = new ResearchService(kb, { planner: external, graphExtract: true, graphSummarize: true, external: [] })
  t.after(() => service.close())
  const doc = await service.upload({ filename: 'facts.txt', content: 'Ирина изучает Маяк.' })
  const view = kb.graph.local('default', 'Ирина')
  assert.ok(view.edges.some(e => e.relation === 'related_to' && e.evidenceRef === doc.id + '-0'))
  assert.ok(!view.edges.some(e => e.relation === 'at'))
  assert.deepEqual(kb.graph.entities('default', 'Фантом'), [])
  assert.ok(kb.db.prepare("SELECT 1 FROM communities WHERE summaryModel='fixture-local'").get())
  const remoteOnly = new ResearchService(new KnowledgeStore(':memory:'), { planner: { next: external.next }, graphExtract: true, graphSummarize: true })
  t.after(() => remoteOnly.close())
  await remoteOnly.upload({ filename: 'facts.txt', content: 'Ирина изучает Маяк.' })
  assert.deepEqual(remoteOnly.knowledge.graph.entities('default', 'Ирина'), [])
})
test('graph HTTP rebuild, stats and scoped entity search; replacement and deletion clean live edges, snapshots remain verifiable', async t => {
  const app = createApp()
  t.after(() => app.close())
  const base = '/api/research', docs = base + '/knowledge/documents'
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload })
  const doc = { profileId: 'a', filename: 'one.md', content: '# Первая\nПроект: Кедр' }
  const id = (await post(docs, doc)).json().id
  const stats = (await app.inject(base + '/graph/stats?profileId=a')).json()
  assert.ok(stats.entities > 0 && stats.edges > 0)
  assert.equal((await post(base + '/graph/rebuild', { profileId: 'a' })).json().edges, stats.edges)
  assert.equal((await post(base + '/graph/rebuild', { profileId: '../a' })).statusCode, 400)
  const entities = (p: string) => app.inject(base + '/graph/entities?profileId=' + p + '&q=' + encodeURIComponent('Кедр')).then(r => r.json())
  assert.equal((await entities('a'))[0].sourceRef, id + '-0')
  assert.deepEqual(await entities('b'), [])
  const run = (await post(base, { profileId: 'a', sources: ['graph'], question: 'Кедр', depth: 'quick' })).json()
  await post(docs, { ...doc, content: '# Вторая\nПроект: Сосна' })
  assert.deepEqual(await entities('a'), [])
  await app.inject({ method: 'DELETE', url: docs + '/' + id + '?profileId=a' })
  assert.equal((await app.inject(base + '/graph/stats?profileId=a')).json().entities, 0)
  assert.match((await app.inject(base + '/' + run.researchId + '/sources/' + id + '-0?profileId=a')).json().text, /Кедр/)
})
test('planning research registry is opt-in; wardrobe exposes only existing profile summary', async t => {
  const { planning, service } = await fixture(t)
  const p = new PlanningService(planning)
  assert.ok(!createPlanningTools(p).some(tool => tool.name === 'research'))
  const tools = createPlanningResearchTools(p, service)
  assert.deepEqual(tools.slice(-5).map(t => t.name), ['research', 'research_get_source', 'research_followup', 'research_save_document', 'research_save_source'])
  const [research] = createResearchTools(service, { profileId: 'demo', caller: 'calendar_agent' })
  const result = await research.execute({ domain: 'planning', sources: ['modules'], question: 'Какие задачи проекта Ёлка просрочены?' })
  assert.ok('answer' in result && result.answer.includes('стенд') && !('trace' in result))
  const [source] = moduleSources({ trends: { moduleContexts: p => p === 'demo' ? [{ module: 'wardrobe', source: 'Сводка', facts: ['Пять образов'], updatedAt: '2026-12-08' }] : [] } })
  const read = async (profile: string) => { const rows = []; for await (const row of source.records(profile, clock())) rows.push(row.hit); return rows }
  assert.equal((await read('demo'))[0].id, 'module:wardrobe:summary:trends')
  assert.deepEqual(await read('other'), [])
})


test('aggregate totals retain every contributing record beyond the retrieval budget', async t => {
  const { finance, service } = await fixture(t)
  await finance.transact('demo', ledger => {
    for (let i = 0; i < 12; i++) ledger.operations.push({ ...ledger.operations[0], id: 'extra-' + i, amount: 1 })
  })
  const run = await service.research({ profileId: 'demo', sources: ['modules'], question: 'Сколько потратил на продукты в ноябре?', depth: 'quick' })
  const result = run.sources[0]
  assert.equal(result.aggregate?.value, 55637)
  assert.equal(result.evidenceRefs?.length, 14)
  for (const ref of result.evidenceRefs!) assert.ok(service.getSource(run.researchId, ref, 'demo').read)
})
test('a failed module read leaves the entire previous graph available', async t => {
  let fail = false
  const data = await demoModules()
  const modules = data.modules.map(source => ({ ...source, async *records(p: string, now: Date) {
    yield* source.records(p, now)
    if (fail) throw new Error('store unavailable')
  } }))
  const service = new ResearchService(new KnowledgeStore(':memory:'), { modules, now: clock })
  t.after(() => { service.close(); data.close() })
  const first = await service.graphSync.rebuild('demo')
  fail = true
  await assert.rejects(service.graphSync.rebuild('demo'), /store unavailable/)
  assert.equal(service.knowledge.graph.stats('demo').edges, first.edges)
  assert.ok(service.knowledge.graph.entities('demo', 'Ёлка').length)
})

test('section research can explicitly follow another module in the same profile', async t => {
  const { service } = await fixture(t)
  for (const source of ['modules', 'graph']) {
    const lookup = (profile: string) => createSectionResearchTool(service, 'finance', profile, AbortSignal.timeout(5000))
      .execute({ question: 'Выпустить каталог?', sources: [source] })
    const own = await lookup('demo')
    assert.match(own.answer, /каталог/iu)
    assert.ok(own.sources.length > 0)
    assert.ok(service.getResult(service.history('demo')[0].researchId, 'demo').sources.some(s => s.id.startsWith('module:planning:')))
    assert.deepEqual((await lookup('other')).sources, [])
  }
})
