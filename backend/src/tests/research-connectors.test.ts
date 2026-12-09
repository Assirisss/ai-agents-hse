import test from 'node:test'
import assert from 'node:assert/strict'
import { retryTransient } from '../research/retry.js'
import { externalConnectors } from '../research/connectors/external.js'
import { PublicSearch, PublicWebReader } from '../trends/web.js'
import { FeedCollector } from '../trends/collector.js'
import { ResearchService } from '../research/service.js'
import { KnowledgeStore } from '../research/knowledge/store.js'

const scope = { profileId: 'secret-profile', domain: 'finance' as const, depth: 'standard' as const }
const signal = new AbortController().signal
const feed = '<rss version="2.0"><channel><title>archive</title><item><title>Archive</title><link>https://example.org/archive</link><description>Archive editions.</description><pubDate>Tue, 20 Oct 2026 07:00:00 GMT</pubDate></item></channel></rss>'
test('real adapters use fixed endpoints, sanitized public queries, bounded injectables and DNS-pinned reading', async t => {
  const outbound: string[] = []
  const reader = new PublicWebReader(async () => [{ address: '93.184.216.34', family: 4 }], async url => {
    outbound.push(url.href)
    const text = url.hostname === 'news.google.com' ? feed : url.hostname === 'api.crossref.org'
      ? JSON.stringify({ message: { items: [{ DOI: '10.1234/test', title: ['Archive papers'] }] } })
      : '<article>' + 'Archive editions. '.repeat(20) + '</article>'
    return { url: url.href, status: 200, headers: {}, text }
  })
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input))
    outbound.push(url.href)
    if (url.hostname.endsWith('wikipedia.org')) return Response.json({ pages: [{ title: 'Archive', key: 'Archive', excerpt: '<span>Archive</span> editions' }] })
    if (url.hostname === 'api.openalex.org') return Response.json({ results: [{ id: 'https://openalex.org/W123', title: 'Archive research', publication_date: '2026-01-01', abstract_inverted_index: { editions: [1], Archive: [0] } }] })
    if (url.hostname === 'search.example') return Response.json({ results: [{ title: 'Archive', url: 'https://example.org/archive', content: 'Archive index' }] })
    return new Response(feed)
  }
  const connectors = externalConnectors(new PublicSearch(reader, 'https://search.example', fetcher), new FeedCollector(fetcher), fetcher, new PublicSearch(reader))
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: connectors })
  t.after(() => service.close())
  await service.upload({ filename: 'private.md', content: 'Archive SECRET-GOAL', profileId: scope.profileId })
  const res = await service.research({ ...scope, question: 'Archive', sources: ['knowledge', 'web', 'papers', 'news', 'rss'] })
  assert.ok(res.sources.some(s => s.kind === 'rss' && s.publishedAt))
  assert.ok(res.sources.some(s => s.kind === 'news'))
  assert.ok(res.sources.some(s => s.url === 'https://openalex.org/W123' && s.snippet === 'Archive editions'))
  assert.ok(res.sources.some(s => s.url === 'https://doi.org/10.1234/test'))
  assert.ok(res.sources.some(s => s.url === 'https://en.wikipedia.org/wiki/Archive'))
  assert.ok(outbound.some(url => url.includes('search.example/search?')))
  assert.ok(outbound.some(url => url.includes('news.google.com/rss/search')))
  assert.ok(!decodeURIComponent(outbound.join(' ')).match(/SECRET|secret-profile|private\.md/))
  const wiki = connectors.find(c => c.kind === 'wikipedia')!
  await wiki.search('Архив', scope, signal)
  assert.equal(new URL(outbound.at(-1)!).hostname, 'ru.wikipedia.org')
  assert.ok(!new URL(outbound.find(url => url.includes('api.openalex.org'))!).searchParams.has('mailto'))
})
test('transient 429/5xx are retried and 403 is terminal', async () => {
  let attempts = 0
  const result = await retryTransient(async () => {
    attempts++
    if (attempts < 3) throw new Error('HTTP ' + (attempts === 1 ? 429 : 502))
    return 'ok'
  }, signal)
  assert.equal(result, 'ok')
  let forbidden = 0
  await assert.rejects(retryTransient(async () => { forbidden++; throw new Error('HTTP 403') }, signal))
  assert.equal(forbidden, 1)
})
