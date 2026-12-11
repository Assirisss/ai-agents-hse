import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { WebFinding } from '../../../../shared/trends.js'
import { readLimitedText } from '../../trends/http.js'
import { canonicalUrl, plainText } from '../../trends/ranking.js'
import { PublicSearch, type SearchObserver, type SearchOptions, type WebResearch } from '../../trends/web.js'
import { retryTransient } from '../retry.js'
import { gatewayFromEnvironment } from '../../llm/gateway.js'

const defaultModel = 'mistralai/mistral-nemo'
const citation = z.object({ type: z.literal('url_citation'), url_citation: z.object({
  url: z.string(), title: z.string(), content: z.string().nullish(),
  start_index: z.number().int().nullish(), end_index: z.number().int().nullish(),
}) })
const annotation = z.union([citation, z.object({ type: z.string().refine(type => type !== 'url_citation') })])
const completion = z.object({
  choices: z.array(z.object({ message: z.object({ annotations: z.array(annotation) }) })).min(1),
  usage: z.object({ cost: z.number().nonnegative().nullish() }).nullish(),
})

export class OpenRouterWebSearch implements WebResearch {
  readonly provider = 'openrouter-parallel'
  private logged = new Set<string>()
  constructor(private key: string, private db: DatabaseSync, private fallback = new PublicSearch(),
    private model = defaultModel, private limit = 150, private fetcher = fetch) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('RESEARCH_WEB_DAILY_LIMIT должен быть целым неотрицательным числом')
    db.exec('CREATE TABLE IF NOT EXISTS research_web_usage(day TEXT PRIMARY KEY, requests INTEGER NOT NULL)')
  }

  async search(query: string, signal: AbortSignal, options?: SearchOptions, observer?: SearchObserver): Promise<WebFinding[]> {
    signal.throwIfAborted()
    const useNews = (gap: string) => {
      if (observer?.onGap) observer.onGap(gap)
      else if (!this.logged.has(gap)) { console.warn(gap); this.logged.add(gap) }
      return retryTransient(() => this.fallback.search(query, signal, options), signal)
    }
    const discoveredAt = new Date().toISOString()
    // Reserve before dispatch, including failures of unknown billing status. One atomic write across processes.
    const reserved = this.limit > 0 && this.db.prepare(`
      INSERT INTO research_web_usage(day, requests) VALUES (?, 1)
      ON CONFLICT(day) DO UPDATE SET requests = requests + 1 WHERE requests < ?
    `).run(discoveredAt.slice(0, 10), this.limit).changes
    if (!reserved) return useNews('Лимит веб-поиска на сегодня исчерпан, использую Google News')
    let cost = 0
    try {
      const response = await this.fetcher('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.key },
        body: JSON.stringify({ model: this.model, max_tokens: 64, usage: { include: true },
          plugins: [{ id: 'web', engine: 'parallel', mode: 'fast', max_results: 8 }],
          messages: [{ role: 'system', content: 'Answer briefly using the search results.' }, { role: 'user',
            content: options ? query + '\nPrefer dated publications from the last ' + options.windowDays + ' days as of ' + options.referenceTime.slice(0, 10) + '.' : query }] }),
      })
      if (!response.ok) {
        await response.body?.cancel()
        if ([402, 429].includes(response.status) || response.status >= 500) {
          return useNews(`OpenRouter недоступен (HTTP ${response.status}), использую Google News`)
        }
        throw new Error(`Веб-поиск OpenRouter ответил HTTP ${response.status}`)
      }
      cost = 0.001
      const raw = await readLimitedText(response, 1_000_000)
      let json: unknown
      try { json = JSON.parse(raw) } catch { throw new Error('Некорректный ответ веб-поиска OpenRouter') }
      const parsed = completion.safeParse(json)
      if (!parsed.success) throw new Error('Некорректный ответ веб-поиска OpenRouter')
      cost = parsed.data.usage?.cost ?? cost
      const seen = new Set<string>()
      const hits: WebFinding[] = []
      for (const item of parsed.data.choices[0].message.annotations) {
        if (!('url_citation' in item)) continue
        const { url: address, title, content } = item.url_citation
        const url = canonicalUrl(address)
        if (!url || seen.has(url)) continue
        const page = new URL(url)
        if (page.username || page.password) continue
        seen.add(url)
        hits.push({ id: 'web-' + createHash('sha256').update(url).digest('hex').slice(0, 16), url,
          title: plainText(title).slice(0, 300) || page.hostname, snippet: plainText(content || '').slice(0, 8000),
          read: false, readable: page.hostname !== 'news.google.com', sourceName: page.hostname, publishedAt: null, discoveredAt, kind: 'page' })
        if (hits.length === 8) break
      }
      return hits
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof TypeError) throw new Error('Не удалось связаться с OpenRouter')
      if (error instanceof Error && error.name === 'TimeoutError') throw new Error('Истёк срок веб-поиска OpenRouter')
      throw error
    } finally { observer?.onWebUsage?.(cost) }
  }
  read(item: WebFinding, signal: AbortSignal) { return this.fallback.read(item, signal) }
  papers(query: string, signal: AbortSignal, options?: SearchOptions) { return this.fallback.papers(query, signal, options) }
}

export function researchWebFromEnvironment(env: NodeJS.ProcessEnv, db: DatabaseSync, web = new PublicSearch(undefined, env.TREND_SEARXNG_URL || undefined)): WebResearch {
  const { provider, apiKey: key } = gatewayFromEnvironment(env)
  if (provider !== 'openrouter') return web
  if (web.provider === 'searxng' || !key || env.RESEARCH_WEB_SEARCH?.trim().toLowerCase() === 'off') return web
  return new OpenRouterWebSearch(key, db, web, env.RESEARCH_WEB_MODEL?.trim() || defaultModel,
    Number(env.RESEARCH_WEB_DAILY_LIMIT?.trim() || 150))
}
