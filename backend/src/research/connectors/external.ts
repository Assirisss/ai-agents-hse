import { createHash } from 'node:crypto'
import { retryTransient } from '../retry.js'
import { z } from 'zod'
import type { WebFinding } from '../../../../shared/trends.js'
import { PublicSearch, type WebResearch } from '../../trends/web.js'
import { readLimitedText } from '../../trends/http.js'
import { canonicalUrl, plainText } from '../../trends/ranking.js'
import { words } from '../../trends/memory.js'
import { sources } from '../../trends/catalog.js'
import { FeedCollector } from '../../trends/collector.js'
import type { SourceConnector, SourceHit } from './types.js'

const sourceId = (kind: string, url: string) => kind + '-' + createHash('sha256').update(url).digest('hex').slice(0, 24)
const present = () => true
const wikiData = z.object({ pages: z.array(z.object({ title: z.string(), key: z.string(), excerpt: z.string().nullish(), description: z.string().nullish() })) })
const worksData = z.object({ results: z.array(z.object({
  id: z.string(), title: z.string().nullable(), doi: z.string().nullish(), publication_date: z.string().nullish(),
  abstract_inverted_index: z.record(z.string(), z.array(z.number().int().nonnegative())).nullish(),
})) })

export function externalConnectors(web: WebResearch = new PublicSearch(), collector = new FeedCollector(), fetcher = fetch, news: WebResearch = new PublicSearch()): SourceConnector[] {
  // Only server-owned API URLs enter fetch. User/discovered URLs go through PublicSearch.read (DNS pinning).
  async function json(url: URL, signal: AbortSignal): Promise<unknown> {
    return retryTransient(async () => {
      const res = await fetcher(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), headers: { Accept: 'application/json', 'User-Agent': 'AIAgentsHSE/1.0 (education research)' } })
      if (!res.ok) { await res.body?.cancel(); throw new Error(`API ответил HTTP ${res.status}. Попробуйте другой источник.`) }
      return JSON.parse(await readLimitedText(res, 900000))
    }, signal)
  }
  const fromWeb = (kind: SourceHit['kind'], item: WebFinding): SourceHit => ({
    id: sourceId(kind, item.url), kind, title: item.title, url: item.url, snippet: item.snippet,
    publisherId: item.publisherId, publishedAt: item.publishedAt || undefined, read: item.read, readable: item.readable, text: item.text,
  })
  const read: SourceConnector['read'] = async (hit, signal) => {
    if (!hit.url) throw new Error('Используйте идентификатор найденной страницы.')
    const page = new URL(hit.url)
    const wiki = /^([a-z][a-z0-9-]{0,14})(?:\.m)?\.wikipedia\.org$/u.exec(page.hostname)
    if (wiki && page.pathname.startsWith('/wiki/')) {
      const api = new URL('/api/rest_v1/page/summary/' + encodeURIComponent(decodeURIComponent(page.pathname.slice(6))), 'https://' + wiki[1] + '.wikipedia.org')
      const { extract } = z.object({ extract: z.string().trim().min(1) }).parse(await json(api, signal))
      return { ...hit, searchSnippet: undefined, read: true, text: extract, snippet: extract.slice(0, 600) }
    }
    const item = await retryTransient(() => web.read({ ...hit, url: hit.url!, publishedAt: hit.publishedAt || null,
      discoveredAt: new Date().toISOString(), sourceName: new URL(hit.url!).hostname, kind: 'page' }, signal), signal)
    if (!item.text || !item.read) throw new Error('Текст страницы недоступен. Выберите другой материал.')
    return { ...fromWeb(hit.kind, item), id: hit.id, text: item.text }
  }
  return [
    ...([['web', web], ['news', news]] as const).map(([kind, provider]): SourceConnector => ({
      kind, available: present, read, search: async (q, opts, signal) => {
        const run = () => provider.search(q, signal, opts.recentWindow, opts)
        // The paid provider retries only its free fallback.
        const hits = provider.provider === 'openrouter-parallel' ? await run() : await retryTransient(run, signal)
        return hits.map(item => ({
          ...fromWeb(kind, item),
          ...((provider.provider === 'openrouter-parallel' && item.kind === 'page' && item.snippet ||
            item.kind === 'news' && 'feedExcerpt' in item && item.feedExcerpt === true) && { searchSnippet: true as const }),
        }))
      },
    })),
    { kind: 'wikipedia', available: present, read, search: async (q, _opts, signal) => {
      const base = /\p{Script=Cyrillic}/u.test(q) ? 'https://ru.wikipedia.org' : 'https://en.wikipedia.org'
      const url = new URL('/w/rest.php/v1/search/page', base)
      url.searchParams.set('q', q)
      url.searchParams.set('limit', '6')
      return wikiData.parse(await json(url, signal)).pages.slice(0, 6).map(p => {
        const url = base + '/wiki/' + encodeURIComponent(p.key)
        return { id: sourceId('wiki', url), kind: 'web', title: p.title.slice(0, 300), url, snippet: plainText(p.excerpt || p.description || '').slice(0, 900), read: false, searchSnippet: p.excerpt ? true : undefined }
      })
    } },
    { kind: 'papers', available: present, read, search: async (q, opts, signal) => {
      const url = new URL('https://api.openalex.org/works')
      url.searchParams.set('search', q)
      url.searchParams.set('per_page', '6')
      const [crossref, alex] = await Promise.allSettled([
        web.papers ? retryTransient(() => web.papers!(q, signal), signal).then(rows => rows.map(item => fromWeb('paper', item))) : Promise.resolve([]),
        json(url, signal).then(raw => worksData.parse(raw).results.slice(0, 6).flatMap(p => {
          const url = canonicalUrl(p.doi || p.id)
          if (!url || !p.title) return []
          const positions = Object.entries(p.abstract_inverted_index || {}).flatMap(([word, indices]) => indices.filter(i => i < 250).map(i => ({ word, i })))
          const snippet = positions.sort((a, b) => a.i - b.i).map(x => x.word).join(' ').slice(0, 1000) || p.title
          return [{ id: sourceId('paper', url), kind: 'paper' as const, url, title: p.title.slice(0, 300), snippet, publishedAt: p.publication_date || undefined, read: false, ...(positions.length && { searchSnippet: true as const }) }]
        })),
      ])
      if (alex.status === 'rejected' && (crossref.status === 'rejected' || !crossref.value.length)) throw new Error('Поиск статей недоступен. Попробуйте web или повторите позже.')
      if (crossref.status === 'rejected') opts.onGap?.('Crossref недоступен. Поиск статей ограничен OpenAlex.')
      if (alex.status === 'rejected') opts.onGap?.('OpenAlex недоступен. Поиск статей ограничен Crossref.')
      const result = [crossref, alex].flatMap(r => r.status === 'fulfilled' ? r.value : [])
      return [...new Map(result.map(hit => [hit.url, hit])).values()]
    } },
    { kind: 'rss', available: present, read, search: async (q, opts, signal) => {
      const feeds = sources.filter(s => opts.domain === 'all' || s.domains.some(d => d === opts.domain))
      const results = await Promise.allSettled(feeds.map(feed => retryTransient(async () => {
        const result = await collector.collect([feed], signal)
        if (result.sources[0]?.status === 'error') throw new Error(result.sources[0].error)
        return result.articles
      }, signal)))
      if (results.length && results.every(r => r.status === 'rejected')) throw new Error('Ленты недоступны. Выберите другой источник.')
      for (const [i, result] of results.entries()) if (result.status === 'rejected') opts.onGap?.('Недоступна лента ' + feeds[i].name + '.')
      const terms = words(q)
      return results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
        .filter(item => terms.some(term => (item.title + ' ' + item.snippet).toLowerCase().includes(term)))
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 8).map(item => ({
          id: sourceId('rss', item.url), kind: 'rss', title: item.title, url: item.url, snippet: item.snippet.slice(0, 600), text: item.snippet, publishedAt: item.publishedAt, read: false,
        }))
    } },
  ]
}
