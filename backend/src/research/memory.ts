import type { DatabaseSync } from 'node:sqlite'
import type { ResearchHistoryItem, ResearchResult } from '../../../shared/research.js'
import type { Request } from './schema.js'
import type { SourceHit } from './connectors/types.js'
import { supportFor } from './evidence.js'
import { words, type TrendMemory } from '../trends/memory.js'
import { ResearchError } from '../trends/schema.js'

export interface Snapshot { request: Request; result: ResearchResult; hits: SourceHit[] }
export class ResearchMemory {
  private recent = new Map<string, Snapshot>()
  constructor(private db: DatabaseSync, private trends?: TrendMemory) {
    db.exec(`CREATE TABLE IF NOT EXISTS research_results(id TEXT PRIMARY KEY, profileId TEXT NOT NULL, domain TEXT NOT NULL,
      question TEXT NOT NULL, answer TEXT NOT NULL, createdAt TEXT NOT NULL, snapshot TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS results_by_profile ON research_results(profileId,createdAt DESC)`)
  }
  save(run: Snapshot) {
    const { request, result } = run
    if (request.remember) {
      this.db.prepare('INSERT INTO research_results VALUES(?,?,?,?,?,?,?)').run(result.researchId, request.profileId, request.domain,
        request.question, result.claims.length ? result.answer : '', result.createdAt, JSON.stringify(run))
    } else {
      this.recent.set(result.researchId, run)
      if (this.recent.size > 32) this.recent.delete(this.recent.keys().next().value!)
    }
  }
  get(id: string, profileId: string): Snapshot {
    const cached = this.recent.get(id)
    if (cached?.request.profileId === profileId) return cached
    const row = this.db.prepare('SELECT snapshot,createdAt FROM research_results WHERE id=? AND profileId=?').get(id, profileId)
    if (!row) throw new ResearchError('Исследование не найдено в профиле.', 404)
    const snapshot: Snapshot = JSON.parse(String(row.snapshot))
    // Results written before modes were introduced contain only request.question and the SQL timestamp.
    for (const source of [...snapshot.result.sources, ...snapshot.hits]) {
      if (source.kind === 'knowledge') source.origin ??= 'user'
    }
    for (const claim of snapshot.result.claims) claim.support ??= supportFor(claim, snapshot.hits)
    // Old answers included this renderer prefix. Preserve the rest of the historical answer and its citations.
    if (snapshot.hits.some(h => h.searchSnippet)) {
      snapshot.result.answer = snapshot.result.answer.replace(/^(• )?По данным поисковой выдачи — /gmu, '$1')
    }
    snapshot.request.saveToKnowledge ??= 'auto'
    snapshot.request.mode ??= 'answer'
    snapshot.result.mode ??= snapshot.request.mode
    snapshot.result.question ??= snapshot.request.question
    snapshot.result.createdAt ??= String(row.createdAt)
    return snapshot
  }
  history(profileId: string): ResearchHistoryItem[] {
    const rows = this.db.prepare(`SELECT id AS researchId, question, createdAt,
      COALESCE(json_extract(snapshot,'$.result.mode'),'answer') AS mode, json_extract(snapshot,'$.result.status') AS status
      FROM research_results WHERE profileId=? ORDER BY createdAt DESC, rowid DESC LIMIT 30`).all(profileId)
    return rows.map(r => ({ researchId: String(r.researchId), question: String(r.question), createdAt: String(r.createdAt),
      mode: r.mode as ResearchHistoryItem['mode'], status: r.status as ResearchHistoryItem['status'] }))
  }
  remove(id: string, profileId: string) {
    if (this.recent.get(id)?.request.profileId === profileId) { this.recent.delete(id); return }
    const result = this.db.prepare('DELETE FROM research_results WHERE id=? AND profileId=?').run(id, profileId)
    if (!result.changes) throw new ResearchError('Исследование не найдено в профиле.', 404)
  }
  search(q: string, { profileId, domain }: Request | Pick<Request, 'domain' | 'profileId'>): SourceHit[] {
    const terms = words(q)
    const result = this.db.prepare(`SELECT id,question,answer,createdAt FROM research_results WHERE profileId=?
      AND (?='all' OR domain=?) AND answer<>'' ORDER BY createdAt DESC LIMIT 100`).all(profileId, domain, domain).map(r => ({
      id: 'memory-' + r.id, title: String(r.question), text: String(r.answer), publishedAt: String(r.createdAt),
    }))
    for (const r of this.trends?.recall(profileId, q, 'live', domain) || []) {
      result.push({ id: 'trends-' + r.id, title: r.query, text: r.summary, publishedAt: r.createdAt })
    }
    return result.map(hit => ({ hit, score: terms.filter(t => (hit.title + ' ' + hit.text).toLowerCase().includes(t)).length }))
      .filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 6)
      .map(({ hit }) => ({ ...hit, kind: 'memory', snippet: hit.text.slice(0, 500), read: true }))
  }
}
