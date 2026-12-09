import test from 'node:test'
import assert from 'node:assert/strict'
import type { Evidence } from '../../../shared/trends.js'
import { FeedCollector } from '../trends/collector.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { ResearchService } from '../research/service.js'
import { createResearchTools } from '../research/tool.js'

const now = new Date('2026-10-20T12:00:00Z')
function publication(topic: string, i: number, age: number): Evidence {
  const url = 'https://publisher' + (i % 2) + '.example/' + topic + i
  return { id: url, url, title: topic + ' study ' + i, snippet: 'Датированная публикация о тренировках и питании.',
    publishedAt: new Date(now.getTime() - age * 86400000).toISOString(),
    sourceName: 'RSS', sourceId: 'science-fitness', publisherId: 'publisher' + (i % 2) }
}

test('single research entry point ranks actual RSS evidence, uses the profile, and freezes both windows', async t => {
  const ages = [1, 2, 6, 8, 12]
  const articles = ['strength', 'nutrition', 'recovery'].flatMap(topic => ages.map((age, i) => publication(topic, i, age)))
  let collections = 0
  class FixtureCollector extends FeedCollector {
    override async collect() { collections++; return { sources: [], articles } }
  }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { now: () => now, collector: new FixtureCollector(), external: [] })
  t.after(() => service.close())
  const tools = createResearchTools(service, { profileId: 'bob', caller: 'research_tool' })
  assert.deepEqual(tools.map(t => t.name), ['research', 'research_get_source', 'research_followup', 'research_save_document', 'research_save_source'])
  assert.match(tools[0].description, /mode=trends/)
  const input = { profileId: 'alice', question: 'Какие тренды?', domain: 'health', sources: [] }
  // Without a mode this question would be routed to trends; an explicit answer stays an answer.
  const answer = await service.research({ ...input, mode: 'answer' })
  assert.equal(answer.mode, 'answer')
  assert.equal(answer.trends, undefined)
  assert.equal(collections, 0)
  service.trendMemory.saveProfile('alice', { interests: ['strength'], excludedTopics: ['recovery'] })
  service.trendMemory.feedback('alice', articles.find(a => a.title === 'nutrition study 0')!.url, 'not_useful')
  const mode = { ...input, mode: 'trends' }
  const result = await service.research(mode)
  assert.equal(collections, 1)
  assert.equal(result.status, 'completed')
  assert.equal(result.mode, 'trends')
  assert.equal(result.question, input.question)
  assert.equal(result.createdAt, now.toISOString())
  assert.equal(result.trends?.referenceTime, now.toISOString())
  assert.equal(result.trends.windowDays, 7)
  const [rising, watch] = result.trends.signals
  assert.deepEqual([rising.id, rising.signal, rising.currentMentions, rising.previousMentions, rising.growthPercent, rising.sourceCount],
    ['strength', 'rising', 3, 2, 50, 2])
  assert.equal(watch.signal, 'watch')
  assert.ok(!result.sources.some(s => /recovery|nutrition study 0/i.test(s.title)))
  assert.match(result.answer, /50%/)
  const computed = result.sources.find(s => s.id === 'signal-' + rising.id)!
  assert.equal(computed.kind, 'rss')
  assert.deepEqual(computed.evidenceRefs, rising.evidenceIds)
  for (const id of rising.evidenceIds) {
    const source = service.getSource(result.researchId, id, 'alice')
    assert.ok(source.kind === 'rss' && source.url && source.publishedAt && !source.read)
  }
  const frozen = await service.followup(result.researchId, 'Сколько упоминаний?', 'alice')
  assert.deepEqual(frozen.trends, result.trends)
  assert.equal(frozen.metrics.searches, 0)
  assert.equal(collections, 1)
  const other = await tools[0].execute({ question: mode.question, mode: mode.mode, domain: mode.domain, sources: mode.sources, windowDays: 1, remember: false })
  assert.ok('trends' in other && other.trends?.signals.some(s => s.id === 'recovery'))
  assert.equal(other.trends.windowDays, 1)
  assert.deepEqual(service.history('bob'), [])
  assert.equal(service.history('alice')[0].mode, 'trends')
})

test('useful feedback and interests rank public sources on cached answer searches, exclusions stay profile scoped', async t => {
  const articles = ['sleep', 'strength', 'nutrition'].map((topic, i) => publication(topic, i, 1))
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{
    kind: 'news', available: () => true, search: async () => articles.map(a => ({ ...a, kind: 'news', read: true })),
  }] })
  t.after(() => service.close())
  const input = { profileId: 'alice', question: 'study', sources: ['news'] }
  await service.research(input)
  service.trendMemory.saveProfile('alice', { interests: ['strength'], excludedTopics: ['sleep'] })
  service.trendMemory.feedback('alice', articles[2].url, 'useful')
  const result = await service.research({ ...input, depth: 'quick' })
  assert.deepEqual(result.sources.map(s => s.url), [articles[2].url, articles[1].url])
})

test('the model sees signal and publication evidence and cannot replace the computed verdict', async t => {
  const ages = [1, 2, 6, 8, 12]
  let attempts = 0
  class FixtureCollector extends FeedCollector {
    override async collect() { return { sources: [], articles: ages.map((age, i) => publication('strength', i, age)) } }
  }
  const service = new ResearchService(new KnowledgeStore(':memory:'), {
    now: () => now, collector: new FixtureCollector(), external: [],
    planner: { async next(messages, tools) {
      const name = tools[0].name
      if (name === 'plan_research') return { content: '', calls: [{ name, arguments: { questions: ['strength'] } }] }
      const context = JSON.parse(messages[1].content)
      const computed = context.excerpts.find((x: { sourceId: string }) => x.sourceId === 'signal-strength')
      assert.ok(context.excerpts.some((x: { sourceId: string }) => !x.sourceId.startsWith('signal-')))
      const quote = computed.text.split('.')[0]
      const text = attempts++ ? quote : 'Рост составляет 900 процентов.'
      return { content: '', calls: [{ name, arguments: { claims: [{ text, sourceIds: [computed.sourceId], quotes: [{ sourceId: computed.sourceId, quote }] }] } }] }
    } },
  })
  t.after(() => service.close())
  const result = await service.research({ question: 'Какие тренды?', mode: 'trends', sources: [] })
  assert.equal(attempts, 2)
  assert.equal(result.trends?.signals[0].growthPercent, 50)
  assert.match(result.answer, /50%/)
  assert.doesNotMatch(result.answer, /900/)
})

test('RSS outage uses archived dates and reports missing feed coverage without synthesizing new signals', async t => {
  const articles = [1, 2, 6, 8, 12].map((age, i) => publication('strength', i, age))
  let available = true
  class ArchiveCollector extends FeedCollector {
    override async collect() {
      const status = available ? 'ok' as const : 'error' as const
      return { sources: [{ sourceId: 'science-fitness', name: 'RSS', status, articleCount: available ? 5 : 0, cached: false }],
        articles: available ? articles : [] }
    }
  }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { now: () => now, collector: new ArchiveCollector(), external: [] })
  t.after(() => service.close())
  const input = { question: 'Какие тренды за 7 дней?', mode: 'trends', domain: 'health', sources: [] }
  const first = await service.research(input)
  assert.equal(first.trends?.signals[0].signal, 'rising')
  available = false
  const fromArchive = await service.research(input)
  assert.deepEqual(fromArchive.trends, first.trends)
  assert.equal(fromArchive.status, 'limited')
  assert.match(fromArchive.gaps.join(' '), /Недоступна RSS/)
  const foreign = await service.research({ ...input, profileId: 'stranger' })
  assert.deepEqual(foreign.trends?.signals, [])
})
