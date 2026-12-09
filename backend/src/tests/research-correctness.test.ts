import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { ResearchService } from '../research/service.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { GraphSync } from '../research/graph/sync.js'
import { assess, checkClaims, extractClaims, modelPassage } from '../research/evidence.js'
import { aggregateIntent, type ModuleSource } from '../research/connectors/modules.js'
import { externalConnectors } from '../research/connectors/external.js'
import { PublicSearch, PublicWebReader } from '../trends/web.js'
import { FeedCollector } from '../trends/collector.js'
import { OpenRouterPlanner, type ResearchPlanner } from '../trends/planner.js'
import type { SourceHit } from '../research/connectors/types.js'
import { requestSchema } from '../research/schema.js'

const page = (id: string, text: string): SourceHit => ({ id, kind: 'web', title: id, url: 'https://' + id + '.example/article', text, snippet: text, read: true })
const claim = (hit: SourceHit, text = hit.snippet) => ({ text, sourceIds: [hit.id], quotes: [{ sourceId: hit.id, quote: hit.snippet }] })
const respond = (name: string, args: unknown) => ({ calls: [{ name, arguments: args }], content: '' })
const abort = new AbortController().signal

test('PDF and DOCX base64 uploads produce citable text, preserve MIME and reject image-only PDFs', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [] })
  t.after(() => service.close())
  const upload = async (filename: string) => service.upload({ filename, profileId: filename.replace('.', '-'),
    contentBase64: (await readFile(new URL('./fixtures/research/' + filename, import.meta.url))).toString('base64') })
  for (const filename of ['retention.pdf', 'retention.docx']) {
    await upload(filename)
    assert.match((await service.research({ profileId: filename.replace('.', '-'), question: 'Archive retention?', sources: ['knowledge'], depth: 'quick' })).answer, /seven days/)
    assert.match(String(service.knowledge.list(filename.replace('.', '-'))[0].mime), filename.endsWith('.pdf') ? /pdf$/ : /wordprocessingml/)
  }
  await assert.rejects(upload('scan.pdf'), /OCR/)
  await assert.rejects(service.upload({ filename: 'bad.docx', contentBase64: 'bad!' }), /Base64/)
})

test('the HTTP document route accepts a binary upload and surfaces the scanned-PDF error', async t => {
  const { createApp } = await import('../app.js')
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [] })
  const app = createApp(undefined, { research: service })
  t.after(() => app.close())
  const upload = async (filename: string) => app.inject({ method: 'POST', url: '/api/research/knowledge/documents',
    payload: { filename, contentBase64: (await readFile(new URL('./fixtures/research/' + filename, import.meta.url))).toString('base64') } })
  assert.equal((await upload('retention.docx')).statusCode, 201)
  const scan = await upload('scan.pdf')
  assert.equal(scan.statusCode, 400)
  assert.match(scan.body, /OCR/)
})

test('domain-scoped upload identities preserve both documents and local retrieval excludes unrelated chunks', async t => {
  const kb = new KnowledgeStore(':memory:')
  const service = new ResearchService(kb, { external: [] })
  t.after(() => service.close())
  const first = await service.upload({ filename: 'notes.md', domain: 'finance', content: 'Archive retention is seven days. '.repeat(200) })
  const other = await service.upload({ filename: 'notes.md', domain: 'health', content: 'Recovery takes two days.' })
  assert.notEqual(first.id, other.id)
  assert.equal(kb.list('default').length, 2)
  const run = await service.research({ question: 'Archive retention?', sources: ['knowledge'], depth: 'quick' })
  assert.equal(run.sources.length, 1)
  assert.ok(run.sources[0].passages!.length > 1)
  assert.equal(run.claims[0].support, 'document')
  assert.deepEqual((await service.research({ question: 'Capital of Australia?', sources: ['knowledge'] })).sources, [])
})

test('claim checking rejects reversed quantities, direction, units and negation', () => {
  const source = page('energy', 'Battery capacity decreased from 20 to 15 percent.')
  const mission = page('mission', 'Artemis III will fly in 2027.')
  assert.doesNotThrow(() => checkClaims([claim(mission, 'Artemis 3 полетит в 2027 году.')], [mission]))
  const contrary = page('other', 'Battery capacity increased from 15 to 20 percent.')
  assert.throws(() => checkClaims([{ text: source.text!, sourceIds: [source.id, contrary.id],
    quotes: [claim(source).quotes[0], claim(contrary).quotes[0]] }], [source, contrary]), /Вывод/)
  for (const text of ['Capacity increased to 15 percent.', 'Capacity decreased from 15 to 20 percent.',
    'Capacity decreased by 50 percent.', 'Capacity did not decrease.', 'Capacity decreased to 15 kilograms.'])
    assert.throws(() => checkClaims([claim(source, text)], [source]), /Вывод/)
})

test('a Russian claim translating an English quote is not rejected for wording, but still for changed numbers', () => {
  const study = page('sleep', 'Recovery sleep may fail to restore memory after 3 to 6.5 hours of sleep restriction.')
  assert.doesNotThrow(() => checkClaims([claim(study, 'Восстановительный сон может не вернуть память после ограничения сна до 3–6,5 часа.')], [study]))
  assert.throws(() => checkClaims([claim(study, 'Восстановительный сон может не вернуть память после ограничения сна до 4–6,5 часа.')], [study]), /Вывод/)
})

test('coverage requires a value and an answer to the requested relationship, including structured evidence', () => {
  assert.equal(assess(['How many batteries failed?'], [page('test', 'The batteries came in three colors.')]).sufficient, false)
  const rows = page('retention', '{"archive_retention_days":30}')
  assert.match(extractClaims('Archive retention days?', [rows], 1)[0].text, /30/)
  assert.match(extractClaims('Archive retention?', [page('table', '| Archive retention | Seven days |')], 1)[0].text, /Seven days/)
  assert.equal(extractClaims('NASA plan?', [page('bad', 'You may like * [NASA lays out a plan](https://a.example)')], 1).length, 0)
  const source = page('study', 'Preface. '.repeat(350) + 'Battery failures reached sixteen percent.')
  const excerpt = modelPassage(source, ['Battery failures?'])
  assert.match(excerpt.text, /sixteen/)
  assert.equal(source.text!.slice(excerpt.startOffset, excerpt.startOffset + excerpt.text.length), excerpt.text)
})

test('live module records supersede stale graph text, unavailable adapters survive a rebuild', async t => {
  let available = true, text = 'Atlas retention is fourteen days.'
  const source: ModuleSource = { module: 'planning', available: () => available, async *records() {
    yield { domain: 'planning', root: { type: 'task', key: 'id', name: 'Atlas' }, links: [],
      hit: { id: 'module:planning:task:id', kind: 'modules', title: 'Atlas', snippet: text, text, read: true } }
  } }
  const kb = new KnowledgeStore(':memory:')
  const service = new ResearchService(kb, { external: [], modules: [source] })
  t.after(() => service.close())
  await service.graphSync.rebuild('default')
  text = 'Atlas retention is seven days.'
  const run = await service.research({ question: 'Atlas retention?', sources: ['graph', 'modules'], depth: 'quick' })
  assert.match(run.answer, /seven/)
  assert.doesNotMatch(run.answer, /fourteen/)
  available = false
  await service.graphSync.rebuild('default')
  await new GraphSync(kb.graph, [], { now: () => new Date() }).rebuild('default')
  assert.equal(kb.graph.stats('default').sources, 1)
})

test('financial phrasing, overdue tasks without a project and relative workout months', () => {
  const now = new Date('2026-12-09T00:00:00Z')
  assert.equal(aggregateIntent('Сколько тратит электромобиль на 100 км?', now), undefined)
  assert.equal(aggregateIntent('Какие у меня просроченные задачи?', now)?.query?.aggregate, 'overdue_tasks')
  assert.equal(aggregateIntent('Сколько тренировок было в этом месяце?', now)?.query?.month, '2026-12')
  assert.equal(aggregateIntent('Сколько я потратил в ноябре?', now)?.query?.month, '2026-11')
  assert.equal(requestSchema.parse({ question: 'Trends over the last 30 days?', windowDays: 7 }).windowDays, 30)
})

test('Wikipedia reads use extracts and one pinned 403 retry uses the browser UA', async () => {
  const calls: string[] = [], agents: (boolean | undefined)[] = []
  const reader = new PublicWebReader(async () => [{ address: '1.1.1.1', family: 4 }], async (url, _addr, _signal, browser) => {
    agents.push(browser)
    return { status: browser ? 200 : 403, text: 'ok', url: url.href, headers: {} }
  })
  assert.equal((await reader.get('https://example.org')).text, 'ok')
  assert.deepEqual(agents, [false, true])
  const [web] = externalConnectors(new PublicSearch(reader), undefined, async input => {
    calls.push(String(input)); return Response.json({ extract: 'Canberra is the Australian capital.' })
  })
  const result = await web.read!({ ...page('canberra', 'Capital'), url: 'https://en.wikipedia.org/wiki/Canberra' }, abort)
  assert.equal(result.text, 'Canberra is the Australian capital.')
  assert.match(calls[0], /en\.wikipedia\.org\/api\/rest_v1\/page\/summary\/Canberra$/)
})

test('topic filtering and a total RSS outage distinguish missing coverage and collection failure', async t => {
  let down = false
  class Feeds extends FeedCollector {
    override async collect() {
      return { sources: [{ sourceId: 'vogue', name: 'Fashion', status: down ? 'error' as const : 'ok' as const, articleCount: down ? 0 : 1, cached: false }],
        articles: down ? [] : [{ id: 'fashion', title: 'New fashion collection', sourceId: 'vogue', publisherId: 'vogue', sourceName: 'Fashion',
          snippet: 'Показы мод и образы сезона.', url: 'https://example.org/fashion', publishedAt: new Date().toISOString() }] }
    }
  }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { collector: new Feeds(), external: [] })
  t.after(() => service.close())
  const request = { question: 'Какие тренды в ИИ для образования?', sources: [], remember: false }
  const result = await service.research(request)
  assert.deepEqual(result.trends?.signals, [])
  assert.match(result.gaps.join(' '), /нет публикаций по теме/)
  down = true
  const failed = await service.research(request)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.trace[0].status, 'error')
  assert.equal((await service.research({ ...request, sources: ['knowledge'] })).status, 'failed')
})

test('privacy permits public synthesis alongside local evidence, and rejects an unrelated plan before search', async t => {
  const seen: string[] = [], queries: string[] = []
  const publicPage = page('archive', 'Archive retention lasts seven days.')
  const planner: ResearchPlanner = { provider: 'openrouter', async next(messages, tools) {
    seen.push(messages[1].content)
    const name = tools[0].name
    return respond(name, name === 'plan_research' ? { questions: ['Football scores?'] } : { claims: [claim(publicPage)] })
  } }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { planner, external: [{
    kind: 'web', available: () => true, async search(q) { queries.push(q); return [publicPage] },
  }] })
  t.after(() => service.close())
  await service.upload({ filename: 'archive.txt', content: 'Archive retention is a PRIVATE-PASSAGE.' })
  const result = await service.research({ question: 'Archive retention?', allowPrivateToModel: false, sources: ['knowledge', 'web'], remember: false })
  assert.deepEqual(queries, ['Archive retention?'])
  assert.equal(result.trace.filter(s => s.tool === 'model_finish').length, 1)
  assert.doesNotMatch(seen.join(' '), /PRIVATE-PASSAGE/)
  assert.match(result.answer, /PRIVATE-PASSAGE/)
})

test('OpenRouter counts compatibility submissions independently from model decisions', async t => {
  let requests = 0
  const planner = new OpenRouterPlanner('test', 'research-compat-test', async () => {
    requests++
    if (requests === 1) return new Response('Filter by Parameters', { status: 404 })
    return Response.json({ choices: [{ message: { tool_calls: [{ id: 'p', function: { name: 'plan_research', arguments: '{"questions":["Archive"]}' } }] } }] })
  })
  const service = new ResearchService(new KnowledgeStore(':memory:'), { planner, external: [] })
  t.after(() => service.close())
  const result = await service.research({ question: 'Archive', sources: [] })
  assert.equal(result.metrics.modelCalls, 1)
  assert.equal(result.metrics.providerSubmissions, 2)
})

test('the first valid refine call runs, the best three facts survive, and save notes are bounded', async t => {
  const p = page('retention', 'Archive retention lasts seven days.')
  const longNote = 'Useful evidence for the next research project. '.repeat(20)
  let searches = 0
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{
    kind: 'web', available: () => true, async search() { return ++searches === 1 ? [] : [p] },
  }], planner: { async next(messages, tools) {
    const name = tools[0].name
    if (name === 'plan_research') return respond(name, { questions: ['Archive retention policy?'] })
    if (name === 'search_web') return { content: '', calls: [{ name, arguments: { queryIndex: 25 } }, { name, arguments: { queryIndex: 1 } }] }
    if (name === 'finish_research') {
      assert.match(tools[0].description, /До 3/)
      const phrases = ['Archive retention is seven days.', 'The archive retains records for seven days.', 'Seven days is the retention period.', 'The archive keeps records for seven days.']
      return respond(name, { claims: phrases.map(text => claim(p, text)) })
    }
    assert.ok(JSON.parse(messages[1].content).pages.length)
    return respond(name, { sourceIds: [p.id], note: longNote })
  } } })
  t.after(() => service.close())
  const result = await service.research({ question: 'Archive retention policy?', output: 'facts', sources: ['web'], saveToKnowledge: 'ask' })
  assert.equal(searches, 2)
  assert.equal(result.claims.length, 3)
  assert.ok(result.trace.some(s => s.tool === 'model_refine' && s.status === 'ok'))
  assert.equal(result.trace.filter(s => s.tool === 'model_finish').length, 1)
  const note = result.knowledgeSuggestions![0].note
  assert.ok(note.length <= 500 && longNote.startsWith(note + ' '))
})

test('follow-ups resolve the cited place, retrieve fresh evidence, and intersect source permissions', async t => {
  const queryLog: string[] = []
  const capital = page('capital', 'The Australian capital is Canberra.')
  const climate = page('climate', 'Canberra has a temperate climate.')
  const planner: ResearchPlanner = { async next(messages, tools) {
    const ctx = JSON.parse(messages[1].content), name = tools[0].name
    if (name === 'plan_research') return respond(name, { questions: [ctx.question] })
    if (name === 'resolve_question') {
      assert.match(ctx.claims.join(' '), /Canberra/)
      return respond(name, { question: 'What climate does Canberra have?' })
    }
    if (name === 'finish_research') return respond(name, { claims: [claim(ctx.question.includes('climate') ? climate : capital)] })
    return respond(name, { queryIndex: 0 })
  } }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { planner, external: [{
    kind: 'web', available: () => true, async search(q) { queryLog.push(q); return [q.includes('climate') ? climate : capital] },
  }] })
  t.after(() => service.close())
  const first = await service.research({ question: 'What is the Australian capital?', sources: ['web'], remember: false })
  const next = await service.followup(first.researchId, 'What is the climate there?')
  assert.ok(queryLog.some(q => /climate.*Canberra/u.test(q)))
  assert.match(next.answer, /temperate climate/)
  assert.ok(next.metrics.searches > 0)
  const narrow = await service.followup(first.researchId, 'What is the climate there?', 'default', { sources: ['knowledge'] })
  assert.equal(narrow.metrics.searches, 0)
  assert.deepEqual(narrow.sources, [])
})

test('paid quota fallback distinguishes publisher excerpts from linked headlines and preserves publisher links', async () => {
  const feed = '<rss version="2.0"><channel><item><title>Archive retention</title><link>https://news.google.com/rss/articles/a</link>' +
    '<description><![CDATA[<a href="https://library.example/news/retention">Archive retention</a><p>The archive retention period is seven days.</p>]]></description>' +
    '<source url="https://library.example">Library</source></item><item><title>Archive retention rules</title><link>https://news.google.com/rss/articles/b</link>' +
    '<description><![CDATA[<a href="https://news.google.com/rss/articles/b">Archive retention rules</a><font>Library</font>]]></description>' +
    '<source url="https://library.example">Library</source></item></channel></rss>'
  const news = new PublicSearch(new PublicWebReader(async () => [{ address: '1.1.1.1', family: 4 }], async url => ({ url: url.href, status: 200, text: feed, headers: {} })))
  const connector = externalConnectors(undefined, undefined, undefined, news).find(c => c.kind === 'news')!
  const [article, headline] = await connector.search('archive retention', { profileId: 'p', domain: 'all', depth: 'standard' }, abort)
  assert.equal(article.url, 'https://library.example/news/retention')
  assert.equal(article.searchSnippet, true)
  assert.equal(article.read, false)
  assert.equal(headline.searchSnippet, undefined)
  assert.equal(headline.readable, false)
})

test('embedding retries after cooldown, backfills missing passages, and cancellation prevents a delayed vector scan', async t => {
  let time = 0, offline = true
  let pause: (() => void) | undefined
  let started: (() => void) | undefined
  let scanned = 0
  const embedder = { model: 'fixture', dim: 2, async embed(texts: string[], kind: string) {
    if (offline) throw Error('offline')
    if (kind === 'query' && started) {
      started()
      await new Promise<void>(resolve => { pause = resolve })
    }
    return texts.map(() => new Float32Array([1, 0]))
  } }
  const kb = new KnowledgeStore(':memory:', embedder, { rank() { scanned++; return [] } }, undefined, () => new Date(time))
  t.after(() => kb.close())
  await kb.index({ profileId: 'p', domain: 'all', origin: 'origin', filename: 'notes.txt', title: 'Archive', content: 'Archive retention lasts seven days.' })
  assert.equal(kb.capabilities().dense, 'unavailable')
  offline = false
  time += 60000
  await kb.search('archive', 'p', 'all')
  assert.equal(kb.capabilities().dense, 'ready')
  assert.equal(kb.db.prepare('select count(*) n from embeddings').get()!.n, 1)
  const controller = new AbortController()
  const pending = new Promise<void>(resolve => { started = resolve })
  const search = kb.search('archive', 'p', 'all', 6, 'rrf', true, controller.signal)
  await pending
  controller.abort()
  await kb.search('archive', 'p', 'all')
  pause!()
  await assert.rejects(search, /abort/i)
  assert.equal(scanned, 1)
})

test('the read budget skips a failed host and reaches another publisher', async t => {
  const pages = ['one', 'two', 'three'].map((id, i) => ({ ...page(id, 'Battery study.'), read: false, text: undefined,
    url: i < 2 ? 'https://blocked.example/' + id : 'https://study.example/three' }))
  const read: string[] = []
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{ kind: 'web', available: () => true, async search() { return pages },
    async read(hit) { read.push(hit.url!); if (hit.url!.includes('blocked')) throw Error('HTTP 403'); return { ...hit, read: true, text: 'The battery study found stable capacity.' } },
  }] })
  t.after(() => service.close())
  const result = await service.research({ question: 'Battery study?', sources: ['web'] })
  assert.equal(read.filter(u => u.includes('blocked')).length, 1)
  assert.match(result.answer, /stable capacity/)
})

test('commit finishes a run while graph enrichment proceeds independently of Stop', async t => {
  const hit = page('research', 'Archive retention lasts seven days.')
  const kb = new KnowledgeStore(':memory:')
  const service = new ResearchService(kb, { graphExtract: true, external: [{ kind: 'web', available: () => true, async search() { return [hit] } }],
    planner: { async next(_messages, tools) {
      const name = tools[0].name
      if (name === 'plan_research') return respond(name, { questions: ['Archive retention?'] })
      if (name === 'finish_research') return respond(name, { claims: [claim(hit)] })
      return respond(name, { sourceIds: [hit.id], note: 'Verified archive policy' })
    } },
  })
  t.after(() => service.close())
  let release!: () => void
  const enrichment = new Promise<void>(resolve => { release = resolve })
  service.graphSync.enrich = async (_profile, _doc, signal) => {
    await enrichment
    signal?.throwIfAborted()
    return { extracted: 0, summarized: 0, errors: 0, localModel: true }
  }
  const controller = new AbortController(), stages: string[] = []
  const result = await service.research({ question: 'Archive retention?', sources: ['web'] }, { signal: controller.signal, onProgress(event) {
    if (event.tool === 'enrich_graph') {
      stages.push(event.status)
      if (event.status === 'started') controller.abort()
    }
  } })
  assert.equal(service.getResult(result.researchId).researchId, result.researchId)
  assert.equal(kb.list('default').length, 1)
  release()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(stages, ['started', 'done'])
})

test('legacy upload aliases migrate without changing document IDs; missing extracted text retains expanded offsets', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'research-migration-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'legacy.sqlite')
  let kb = new KnowledgeStore(file)
  const content = 'Archive retention is seven days. '.repeat(120)
  const old = await kb.index({ profileId: 'p', domain: 'finance', title: 'Notes', filename: 'notes.md', content, origin: 'upload/notes.md' })
  kb.db.exec("UPDATE documents SET extractedText=''")
  kb.close()
  kb = new KnowledgeStore(file)
  const service = new ResearchService(kb, { external: [] })
  t.after(() => service.close())
  const hits = await kb.search('Archive retention', 'p', 'finance')
  for (const hit of hits) assert.equal(hit.text, content.slice(hit.startOffset, hit.endOffset))
  const other = await service.upload({ profileId: 'p', domain: 'health', filename: 'notes.md', content: 'Recovery is gradual.' })
  const replacement = await service.upload({ profileId: 'p', domain: 'finance', filename: 'notes.md', content: 'Archive retention is ten days.' })
  assert.equal(replacement.id, old.id)
  assert.notEqual(replacement.id, other.id)
})

test('section and general tool handoffs expose excerpt support alongside citations', async () => {
  const { createSectionResearchTool } = await import('../research/section-tool.js')
  const { createResearchTools } = await import('../research/tool.js')
  const h = { ...page('rates', 'Ставки по банковским вкладам выросли.'), read: false, text: undefined, searchSnippet: true as const }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{ kind: 'web', available: () => true, async search() { return [h] } }] })
  try {
    const section = createSectionResearchTool(service, 'finance', 'p', abort)
    const result = await section.execute({ publicTopic: 'Какие сейчас ставки по банковским вкладам?', sources: ['web'] })
    assert.ok('claims' in result && result.claims[0].support === 'excerpt')
    const ordinary = await createResearchTools(service)[0].execute({ question: 'Ставки по вкладам?', sources: ['web'] })
    assert.ok('claims' in ordinary && ordinary.claims[0].support === 'excerpt')
  } finally { service.close() }
})

test('translated population evidence covers the question even when the claim uses a different word for residents', async t => {
  const quote = 'More than 410,000 people live in Canberra.'
  const englishSource = { ...page('people', quote), text: undefined, read: false, searchSnippet: true as const }
  const capital = { ...page('capital', 'Canberra is the capital of Australia.'), text: undefined, read: false, searchSnippet: true as const }
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{ kind: 'web', available: () => true, async search() { return [capital, englishSource] } }],
    planner: { async next(_messages, tools) {
      const name = tools[0].name
      if (name === 'plan_research') return respond(name, { questions: ['Какая столица Австралии и сколько там жителей?'] })
      if (name === 'finish_research') return respond(name, { claims: [claim(capital, 'Столица Австралии — Канберра.'), claim(englishSource, 'В Канберре проживает более 410 000 человек.')] })
      return respond(name, { queryIndex: 0 })
    } },
  })
  t.after(() => service.close())
  const result = await service.research({ question: 'Какая столица Австралии и сколько там жителей?', sources: ['web'], remember: false })
  assert.match(result.answer, /410 000 человек/)
  assert.deepEqual(result.gaps, ['Часть выводов основана на фрагментах поисковой выдачи или ленты.'])
  assert.equal(result.confidence, 'medium')
})

test('follow-up privacy prevents reconstruction of a private antecedent in any hosted model or search request', async t => {
  const sent: string[] = [], queries: string[] = []
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{ kind: 'web', available: () => true,
    async search(q) { queries.push(q); return [] },
  }], planner: { provider: 'openrouter', async next(messages, tools) {
    sent.push(messages[1].content)
    const name = tools[0].name
    return respond(name, name === 'plan_research' ? { questions: ['Archive project?'] } : { queryIndex: 0 })
  } } })
  t.after(() => service.close())
  await service.upload({ filename: 'project.txt', content: 'Archive project — PrivateDomainName. Archive retention is seven days.' })
  for (const sources of [['knowledge'], ['knowledge', 'web']]) {
    const run = await service.research({ question: 'Archive project?', sources, allowPrivateToModel: false })
    await service.followup(run.researchId, 'What is the climate there?', 'default', { allowPrivateToModel: true })
  }
  assert.doesNotMatch([...sent, ...queries].join('\n'), /PrivateDomainName/)
})

test('the initial schedule gives every selected family a search before repeating private lookups', async t => {
  const visited: string[] = []
  const modules: ModuleSource[] = (['planning', 'health', 'finance', 'wardrobe'] as const).map(module => ({
    module, available: () => true, async *records() {},
  }))
  const service = new ResearchService(new KnowledgeStore(':memory:'), { modules, external: (['web', 'news', 'papers'] as const).map(kind => ({
    kind, available: () => true, async search(q) { visited.push(kind + '/' + q); return [] },
  })), planner: { async next(_messages, tools) {
    const name = tools[0].name
    return respond(name, name === 'plan_research' ? { questions: ['archive retention', 'archive retention dates', 'archive retention policy'] } : { queryIndex: 0 })
  } } })
  t.after(() => service.close())
  const question = 'archive retention?', result = await service.research({ question, sources: ['knowledge', 'memory', 'graph', 'modules', 'news', 'papers', 'web'] })
  assert.ok(result.metrics.searches <= 10)
  for (const kind of ['web', 'news', 'papers']) assert.ok(visited.includes(kind + '/' + question))
})

test('a report uses English headings and the stored quotes retain their original language', async t => {
  const h = page('archive', 'Архив хранится семь дней.')
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{ kind: 'web', available: () => true, async search() { return [h] } }],
    planner: { async next(_messages, tools) {
      const name = tools[0].name
      return respond(name, name === 'plan_research' ? { questions: ['Archive retention?'] } :
        name === 'finish_research' ? { claims: [claim(h, 'Archive retention is seven days.')] } : { queryIndex: 0 })
    } },
  })
  t.after(() => service.close())
  const result = await service.research({ question: 'Archive retention?', sources: ['web'], output: 'report', remember: false })
  assert.match(result.answer, /^### Finding 1/)
  assert.match(result.answer, /> Архив хранится семь дней\./)
  assert.doesNotMatch(result.gaps.join(' '), /[а-яё]/iu)
})

test('historical excerpt claims recover their support type without the obsolete rendering prefix', async t => {
  const h = { ...page('archive', 'Архив хранит протокол.'), read: false, text: undefined, searchSnippet: true as const }
  const kb = new KnowledgeStore(':memory:')
  const service = new ResearchService(kb, { external: [{ kind: 'web', available: () => true, async search() { return [h] } }] })
  t.after(() => service.close())
  const run = await service.research({ question: 'Архив?', sources: ['web'] })
  const row = kb.db.prepare('SELECT snapshot FROM research_results WHERE id=?').get(run.researchId)!
  const legacy = JSON.parse(String(row.snapshot))
  delete legacy.result.claims[0].support
  legacy.result.answer = 'По данным поисковой выдачи — ' + run.answer
  kb.db.prepare('UPDATE research_results SET snapshot=? WHERE id=?').run(JSON.stringify(legacy), run.researchId)
  const opened = service.getResult(run.researchId)
  assert.equal(opened.answer, run.answer)
  assert.equal(opened.claims[0].support, 'excerpt')
})

test('extractive news fallback distinguishes a numbered mission from its predecessor', () => {
  const question = 'Что нового с миссией Artemis 3?'
  const previous = page('previous', 'Миссия Artemis II прошла запланированную проверку.')
  const target = page('target', 'Для миссии Artemis III выбрали новую орбиту.')
  assert.deepEqual(extractClaims(question, [previous], 3), [])
  assert.match(extractClaims(question, [previous, target], 3)[0].text, /Artemis III/)
})

test('network failures reach the trace as short Russian reasons, not OpenSSL internals', async () => {
  const { networkError } = await import('../trends/web.js')
  const tls = Object.assign(new Error('80E1C8F801000000:error:1C800064:Provider routines:gcm_cipher_internal:bad decrypt:providers/implementations/ciphers/ciphercommon_gcm.c:500:'), { code: 'ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC' })
  assert.equal(networkError(tls).message, 'Не удалось установить защищённое соединение с сайтом')
  assert.equal(networkError(Object.assign(new Error('getaddrinfo ENOTFOUND x.example'), { code: 'ENOTFOUND' })).message, 'Адрес сайта не найден')
  assert.equal(networkError(new Error('Страница слишком большая')).message, 'Страница слишком большая')
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
  assert.equal(networkError(abort), abort)
})
