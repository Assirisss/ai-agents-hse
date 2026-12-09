import { createHash } from 'node:crypto'
import type { ResearchSource } from '../../../shared/research.js'
import type { ResearchPlanner } from '../trends/planner.js'
import { FeedCollector } from '../trends/collector.js'
import type { Evidence } from '../../../shared/trends.js'
import { canonicalUrl } from '../trends/ranking.js'
import { relevance } from '../trends/personalization.js'
import { collectTrendEvidence } from './trends.js'
import { TrendMemory } from '../trends/memory.js'
import { ZodError } from 'zod'
import { ResearchError } from '../trends/schema.js'
import { runResearch, budgets, type Runtime } from './agent.js'
import { externalConnectors } from './connectors/external.js'
import type { SourceConnector, SourceHit } from './connectors/types.js'
import { savablePage } from './knowledge/source.js'
import { KnowledgeStore, type DocumentInput } from './knowledge/store.js'
import { ResearchMemory, type Snapshot } from './memory.js'
import { requestSchema, resultSchema, questionSchema, uploadSchema, saveDocumentSchema, saveSourceSchema, type Request } from './schema.js'
import { uploadText } from './knowledge/files.js'
import { publicSource } from './evidence.js'
import { moduleSources, rankRecords, type ModuleSource } from './connectors/modules.js'
import { traversalLimits } from './graph/types.js'

/** The caller's input is validated before this. A schema failure inside a run is our bug, not a bad request: log it, answer 500. */
async function internal<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() } catch (error) {
    if (!(error instanceof ZodError)) throw error
    console.error('[research] internal validation failed', JSON.stringify(error.issues).slice(0, 2000))
    throw new ResearchError('Исследование не удалось завершить из-за внутренней ошибки. Повторите запрос.', 500)
  }
}
import { GraphSync } from './graph/sync.js'

export type ToolScope = Pick<Request, 'profileId' | 'caller'> & { domain?: Request['domain'] }

type Dependencies = { collector?: FeedCollector; modules?: ModuleSource[]; now?: () => Date; graphPlanner?: ResearchPlanner; graphExtract?: boolean; graphSummarize?: boolean; planner?: ResearchPlanner; trends?: TrendMemory; external?: SourceConnector[] }
export class ResearchService {
  readonly trendMemory: TrendMemory
  private readonly collector: FeedCollector
  readonly graphSync: GraphSync
  private readonly maintenance = new AbortController()
  private active = 0
  private readonly connectors: SourceConnector[]
  private readonly memory: ResearchMemory
  private cache = new Map<string, { until: number; hits: SourceHit[] }>()
  private pages = new Map<string, { until: number; hit: SourceHit }>()
  constructor(readonly knowledge: KnowledgeStore, private deps: Dependencies = {}) {
    this.collector = deps.collector ?? new FeedCollector()
    this.trendMemory = deps.trends ?? new TrendMemory()
    this.memory = new ResearchMemory(knowledge.db, this.trendMemory)
    const now = deps.now || (() => new Date())
    const modules = deps.modules || moduleSources({ trends: deps.trends })
    this.graphSync = new GraphSync(knowledge.graph, modules, { planner: deps.graphPlanner || deps.planner, extract: deps.graphExtract, summarize: deps.graphSummarize, now })
    this.connectors = [
      { kind: 'graph', available: () => true, search: async (q, opts) => {
        if (opts.graphMode === 'global') {
          const result = knowledge.graph.global(opts.profileId, q, opts.domain, traversalLimits[opts.depth])
          return [...result.partials, ...result.hits]
        }
        return knowledge.graph.local(opts.profileId, q, opts.domain, traversalLimits[opts.depth]).hits.slice(0, 8)
      } },
      ...modules.map((source): SourceConnector => ({ kind: 'modules', module: source.module, available: () => source.available(),
        search: async (q, scope, signal) => {
          if (scope.aggregate) return await source.aggregate?.(scope.profileId, scope.aggregate, now()) || []
          const rows: SourceHit[] = []
          for await (const r of source.records(scope.profileId, now())) { signal.throwIfAborted(); rows.push(r.hit) }
          return rankRecords(q, rows)
        },
      })),
      { kind: 'knowledge', available: () => true, search: (q, opts, signal) => knowledge.search(q, opts.profileId, opts.domain, 6, 'rrf', opts.depth !== 'quick', signal) },
      { kind: 'memory', available: () => true, search: async (q, opts) => this.memory.search(q, opts) },
      ...(deps.external || externalConnectors(undefined, this.collector)).map((connector): SourceConnector => ({
        kind: connector.kind, available: () => connector.available(),
        read: connector.read && (async (hit, signal, profileId) => {
          const page = await connector.read!(hit, signal)
          signal.throwIfAborted()
          this.pages.set(JSON.stringify([profileId, connector.kind, hit.id]), { until: Date.now() + 600000, hit: page })
          if (this.pages.size > 128) this.pages.delete(this.pages.keys().next().value!)
          return page
        }),
        search: async (query, opts, signal) => {
          const key = JSON.stringify([connector.kind, opts.profileId, opts.domain, query, opts.recentWindow?.referenceTime.slice(0, 10)])
          const cached = this.cache.get(key)
          if (cached && cached.until > Date.now()) return cached.hits.map(hit => {
            const page = this.pages.get(JSON.stringify([opts.profileId, connector.kind, hit.id]))
            return page && page.until > Date.now() ? page.hit : hit
          })
          if (opts.depth === 'quick') {
            opts.onGap?.('Для ' + connector.kind + ' нет результата в кэше. Живой поиск доступен в standard и deep.')
            return []
          }
          let complete = true
          const hits = await connector.search(query, { ...opts, onGap: message => { complete = false; opts.onGap?.(message) } }, signal)
          signal.throwIfAborted()
          if (complete) this.cache.set(key, { until: Date.now() + 600000, hits })
          if (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!)
          return hits
        },
      })),
    ]
  }
  capabilities() {
    return { sources: [...new Set(this.connectors.filter(c => c.available()).map(c => c.kind))], modules: this.graphSync.modules.filter(m => m.available()).map(m => m.module), retrieval: this.knowledge.capabilities(),
      planner: this.deps.planner?.provider || null, maxConcurrent: 3, budgets, traversalLimits }
  }
  async research(input: unknown, runtime: Runtime = {}) {
    const request = requestSchema.parse(input)
    return internal(() => this.run(request, runtime))
  }
  private async run(request: Request, runtime: Runtime, saved?: Snapshot) {
    if (this.active >= 3) throw new ResearchError('Три исследования уже выполняются. Повторите позже.', 429)
    this.active++
    try {
      const now = this.deps.now?.() ?? new Date()
      const profile = this.trendMemory.profile(request.profileId)
      const score = (hit: SourceHit) => relevance({ ...hit, url: hit.url ? canonicalUrl(hit.url) ?? hit.url : '' }, profile, this.trendMemory, 'live').score
      let fresh: Evidence[] = []
      let prepared: Awaited<ReturnType<KnowledgeStore['prepareIndex']>>[] = []
      const snapshot = await runResearch(request, this.connectors, { runtime, model: this.deps.planner, saved, now, score,
        preparePages: async (researchId, hits, note, signal) => {
          const writes = []
          for (const hit of hits) writes.push(await this.knowledge.prepareIndex(this.pageDocument(request, researchId, hit, note, true, signal)))
          signal.throwIfAborted()
          prepared = writes
        },
        collectTrends: async signal => {
          const collection = await collectTrendEvidence(request, now, signal, this.collector, this.trendMemory, profile)
          fresh = collection.fresh
          return collection
        },
      })
      runtime.signal?.throwIfAborted()
      resultSchema.parse(snapshot.result)
      if (request.remember && fresh.length) this.trendMemory.archive(request.profileId, fresh, 'live')
      if (!prepared.length) this.memory.save(snapshot)
      else {
        const start = performance.now()
        let indexed: { id: string; deduplicated: boolean }[] = []
        try {
          indexed = this.knowledge.graph.transaction(() => {
            const results = prepared.map(commit => commit())
            this.memory.save(snapshot)
            return results
          })
        } catch (error) {
          runtime.signal?.throwIfAborted()
          const result = snapshot.result
          const message = error instanceof ResearchError ? error.message : 'Не удалось записать документы в базу знаний.'
          result.trace.push({ tool: 'index_knowledge', label: 'Сохраняю документы', status: 'error', caller: request.caller, runId: result.researchId,
            durationMs: Math.round(performance.now() - start), summary: message })
          result.metrics.errors++
          result.gaps.push(message)
          result.status = 'limited'
          result.stopReason = message
          this.memory.save(snapshot)
        }
        const enrich = (this.deps.graphExtract ?? process.env.RESEARCH_GRAPH_EXTRACT === 'model') ||
          (this.deps.graphSummarize ?? process.env.RESEARCH_GRAPH_SUMMARIZE === 'model')
        if (enrich) for (const doc of indexed.filter(d => !d.deduplicated)) {
          const notify = (status: 'started' | 'done' | 'failed') => {
            try {
              runtime.onProgress?.({ step: 'save', tool: 'enrich_graph', phase: 'enrich', runId: snapshot.result.researchId,
                label: 'Обновляю связи документа в графе знаний', status })
            } catch { /* The committed report is independent of observer lifetime. */ }
          }
          notify('started')
          void this.graphSync.enrich(request.profileId, doc.id, this.maintenance.signal)
            .then(result => notify(result.errors ? 'failed' : 'done'), () => notify('failed'))
        }
      }
      return snapshot.result
    } finally { this.active-- }
  }
  getRequest(researchId: string, profileId = 'default') { return structuredClone(this.memory.get(researchId, profileId).request) }
  history(profileId = 'default') { return this.memory.history(profileId) }
  remove(researchId: string, profileId = 'default') { this.memory.remove(researchId, profileId) }
  getResult(researchId: string, profileId = 'default') { return this.memory.get(researchId, profileId).result }
  getSource(researchId: string, sourceId: string, profileId = 'default'): ResearchSource & { text: string } {
    const source = this.memory.get(researchId, profileId).hits.find(h => h.id === sourceId)
    if (!source) throw new ResearchError('Источник не найден. Выберите sourceId из этого исследования.', 404)
    return { ...publicSource(source), text: source.text || source.snippet }
  }
  async followup(researchId: string, question: string, profileId = 'default', runtime: Runtime = {}) {
    const snapshot = this.memory.get(researchId, profileId)
    const sources = snapshot.request.sources.filter(s => !runtime.sources || runtime.sources.includes(s))
    const allowed = (hit: SourceHit) => !runtime.sources || (sources.includes('graph') && Boolean(hit.graphEdges?.length)) ||
      sources.includes(hit.kind === 'paper' ? 'papers' : hit.kind)
    const narrowed = { ...snapshot, hits: snapshot.hits.filter(allowed) }
    const parsed = questionSchema.parse(question)
    return internal(() => this.run({ ...snapshot.request, question: parsed, sources,
      allowPrivateToModel: snapshot.request.allowPrivateToModel && (runtime.allowPrivateToModel ?? false) }, runtime, narrowed))
  }
  private pageDocument(scope: ToolScope, researchId: string, hit: SourceHit, note: string | undefined, automated: boolean, signal?: AbortSignal) {
    const page = savablePage(hit)
    if (!page) throw new ResearchError('Можно сохранить только прочитанную страницу первоисточника с полным текстом.')
    return { ...page, profileId: scope.profileId, domain: scope.domain ?? 'all',
      origin: 'web/' + page.sourceUrl, filename: 'page.txt', automated, signal,
      provenance: { origin: 'web' as const, savedBy: scope.caller, sourceUrl: page.sourceUrl, publishedAt: page.publishedAt, researchId, note } }
  }
  async saveSource(input: unknown, scope: ToolScope, manual = false, signal?: AbortSignal) {
    const { researchId, sourceId, note } = saveSourceSchema.parse(input)
    const snapshot = this.memory.get(researchId, scope.profileId)
    if (!manual && (!snapshot.request.remember || snapshot.request.saveToKnowledge !== 'auto')) {
      throw new ResearchError('Для этого исследования источник может сохранить только пользователь.', 403)
    }
    const hit = snapshot.hits.find(h => h.id === sourceId)
    if (!hit) throw new ResearchError('Источник не найден в этом исследовании.', 404)
    // Section agents see private ledger/calendar data. Keep arbitrary annotations
    // in local agent notes; an external citation can carry only a public excerpt.
    if (scope.domain && scope.caller === scope.domain + '_agent' && note && !hit.text?.includes(note)) {
      throw new ResearchError('Для внешней страницы опустите note или процитируйте публичный текст.')
    }
    const doc = this.pageDocument({ ...scope, domain: snapshot.request.domain }, researchId, hit, note, !manual, signal)
    return this.indexDocument(doc)
  }
  async saveDocument(input: unknown, scope: ToolScope, signal?: AbortSignal) {
    const doc = saveDocumentSchema.parse(input)
    if (scope.domain && doc.domain && doc.domain !== scope.domain) throw new ResearchError('Область документа ограничена разделом.')
    const sourceUrl = doc.sourceUrl && canonicalUrl(doc.sourceUrl) || undefined
    const domain = scope.domain ?? doc.domain ?? 'all'
    const identity = sourceUrl ?? createHash('sha256').update(doc.content).digest('hex')
    return this.indexDocument({ ...doc, profileId: scope.profileId, domain,
      origin: 'agent/' + JSON.stringify([domain, scope.caller, identity]), filename: 'note.txt', automated: true, signal,
      provenance: { origin: 'agent', savedBy: scope.caller, sourceUrl, note: doc.note } })
  }
  async upload(input: unknown, signal?: AbortSignal) {
    const doc = uploadSchema.parse(input)
    return this.indexDocument({ ...doc, content: await uploadText(doc, signal), origin: 'upload:' + JSON.stringify([doc.domain, doc.filename]), title: doc.title || doc.filename, signal })
  }
  private async indexDocument(doc: DocumentInput) {
    const result = await this.knowledge.index(doc)
    if (!result.deduplicated) await this.graphSync.enrich(doc.profileId, result.id, doc.signal)
    return result
  }
  close() { this.maintenance.abort(); this.knowledge.close(); if (!this.deps.trends) this.trendMemory.close() }
}
