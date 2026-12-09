import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { ResearchService } from '../research/service.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { PublicSearch, PublicWebReader } from '../trends/web.js'
import { externalConnectors } from '../research/connectors/external.js'
import { OpenRouterWebSearch, researchWebFromEnvironment } from '../research/connectors/openrouter-search.js'

const signal = new AbortController().signal
const query = 'Canberra population'
const url = 'https://example.org/canberra'
const cite = (url: string) => ({ type: 'url_citation', url_citation: {
  url, title: 'Canberra', content: '<b>Population</b> figures', start_index: 1, end_index: 8,
} })
const response = () => Response.json({ choices: [{ message: { content: 'model output', annotations: [
  cite(url + '?utm_source=ref#test'), cite(url), cite('file:///tmp/test'), { type: 'other' },
] } }], usage: { cost: 0.00113 } })
const news = () => new PublicSearch(new PublicWebReader(
  async () => [{ address: '1.1.1.1', family: 4 }],
  async target => {
    if (target.hostname !== 'news.google.com') throw new Error('Сайт ответил HTTP 406')
    return { url: target.href, status: 200, headers: {}, text: '<rss version="2.0"><channel><item><title>Canberra population</title><link>https://news.google.com/item</link></item></channel></rss>' }
  },
))

test('Parallel submits the selected model and maps unique URL annotations to unread evidence', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const web = new OpenRouterWebSearch('key', db, news(), 'test/model', 1, async (endpoint, init) => {
    assert.equal(endpoint, 'https://openrouter.ai/api/v1/chat/completions')
    const body = JSON.parse(String(init?.body))
    assert.equal(body.model, 'test/model')
    assert.deepEqual(body.plugins, [{ id: 'web', engine: 'parallel', mode: 'fast', max_results: 8 }])
    assert.equal(body.messages[1].content, query)
    assert.equal(init?.redirect, 'error')
    return response()
  })
  const costs: number[] = []
  const hits = await web.search(query, signal, undefined, { onWebUsage: cost => costs.push(cost) })
  assert.equal(hits.length, 1)
  const [hit] = hits
  assert.equal(hit.url, url)
  assert.equal(hit.title, 'Canberra')
  assert.equal(hit.readable, true)
  assert.equal(hit.publishedAt, null)
  assert.equal(hit.kind, 'page')
  await assert.rejects(web.read(hit, signal), /406/)
  assert.equal(hit.read, false)
  assert.equal(hit.snippet, 'Population figures')
  assert.deepEqual(costs, [0.00113])
})

test('invalid JSON and malformed URL citations produce a short validation error', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  for (const body of ['{', JSON.stringify({ choices: [{ message: { annotations: [{ type: 'url_citation', url_citation: { url: 42 } }] } }] })]) {
    const web = new OpenRouterWebSearch('key', db, news(), undefined, 150, async () => new Response(body))
    await assert.rejects(web.search(query, signal), { message: 'Некорректный ответ веб-поиска OpenRouter' })
  }
})

test('UTC budget survives reopening SQLite and concurrent callers share one remaining slot', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'research-budget-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'research.sqlite')
  let db = new DatabaseSync(path)
  let attempts = 0
  const make = () => new OpenRouterWebSearch('key', db, news(), undefined, 2, async () => { attempts++; return response() })
  await make().search(query, signal)
  db.close()
  db = new DatabaseSync(path)
  t.after(() => db.close())
  const web = make()
  const gaps: string[] = []
  const search = () => web.search(query, signal, undefined, { onGap: gap => gaps.push(gap) })
  const hits = await Promise.all([search(), search()])
  assert.equal(attempts, 2)
  assert.deepEqual(hits.map(rows => rows[0].kind), ['page', 'news'])
  assert.match(gaps[0], /Лимит.*Google News/)
  assert.equal(db.prepare('SELECT requests FROM research_web_usage WHERE day=?').get(new Date().toISOString().slice(0, 10))?.requests, 2)
  db.exec("UPDATE research_web_usage SET day='2000-01-01'")
  await search()
  assert.equal(attempts, 3)
})

for (const status of [402, 429, 503]) test('research web exposes the Google News gap on HTTP ' + status, async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  let attempts = 0
  const web = new OpenRouterWebSearch('key', db, news(), undefined, 150, async () => { attempts++; return new Response(null, { status }) })
  const [connector, newsConnector] = externalConnectors(web, undefined, undefined, news())
  const gaps: string[] = []
  const costs: number[] = []
  const opts = { depth: 'standard', profileId: 'test', domain: 'all', onGap: (msg: string) => gaps.push(msg), onWebUsage: (cost: number) => costs.push(cost) } as const
  assert.equal((await connector.search(query, opts, signal))[0].url, 'https://news.google.com/item')
  assert.equal((await newsConnector.search(query, opts, signal))[0].kind, 'news')
  assert.deepEqual(gaps, [`OpenRouter недоступен (HTTP ${status}), использую Google News`])
  assert.deepEqual(costs, [0])
  assert.equal(attempts, 1)
})

test('research provider selection honors SearXNG, the off switch and missing credentials', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const key = { OPENROUTER_API_KEY: 'key' }
  assert.equal(researchWebFromEnvironment(key, db).provider, 'openrouter-parallel')
  assert.equal(researchWebFromEnvironment({ ...key, TREND_SEARXNG_URL: 'http://localhost' }, db).provider, 'searxng')
  assert.equal(researchWebFromEnvironment({ ...key, RESEARCH_WEB_SEARCH: 'off' }, db).provider, 'google-news-rss')
  assert.equal(researchWebFromEnvironment({}, db).provider, 'google-news-rss')
  assert.throws(() => researchWebFromEnvironment({ ...key, RESEARCH_WEB_DAILY_LIMIT: '-1' }, db), /DAILY_LIMIT/)
})

test('research cites an annotation as a search snippet after a failed read and reports usage', async t => {
  const store = new KnowledgeStore(':memory:')
  const quote = 'Canberra population estimates are published by the Australian Bureau of Statistics.'
  const web = new OpenRouterWebSearch('key', store.db, news(), undefined, 1, async () => {
    const annotation = cite(url)
    annotation.url_citation.content = quote
    return Response.json({ choices: [{ message: { annotations: [annotation] } }], usage: { cost: 0.0012 } })
  })
  const [connector] = externalConnectors(web)
  const service = new ResearchService(store, { external: [connector] })
  t.after(() => service.close())
  const result = await service.research({ question: query, sources: ['web'], depth: 'standard' })
  assert.equal(result.metrics.webSearchRequests, 1)
  assert.equal(result.metrics.webSearchCostUsd, 0.0012)
  assert.equal(result.sources[0].read, false)
  assert.equal(result.sources[0].searchSnippet, true)
  assert.equal(result.claims[0].quotes[0].quote, quote)
  assert.doesNotMatch(result.answer, /По данным поисковой выдачи/)
  assert.equal(result.claims[0].support, 'excerpt')
  assert.equal(result.status, 'limited')
  assert.equal(result.confidence, 'medium')
})
