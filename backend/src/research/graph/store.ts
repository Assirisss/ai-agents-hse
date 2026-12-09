import type { DatabaseSync } from 'node:sqlite'
import { keywords } from '../evidence.js'
import type { SourceHit } from '../connectors/types.js'
import { communities } from './communities.js'
import { documentFacts, type Chunk } from './extract.js'
import { traversalLimits, type TraversalLimits, nameAliases, digest, nodeId, normalize, type Contribution, type Domain, type Edge, type Entity, type Node } from './types.js'

type Row = Record<string, unknown>
function entity(row: Row): Entity {
  return { ...row, aliases: JSON.parse(String(row.aliases)), attrs: JSON.parse(String(row.attrs)) } as Entity
}
const scope = "(?='all' OR domain IN ('all',?))"
const domains = { finance: /финанс|расход|бюджет/u, planning: /планирован|задач/u, health: /здоров|трениров/u, wardrobe: /гардероб/u }

export class GraphStore {
  constructor(readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS graph_sources(profileId TEXT,ref TEXT,domain TEXT,documentId TEXT,hit TEXT NOT NULL,PRIMARY KEY(profileId,ref));
      CREATE INDEX IF NOT EXISTS graph_documents ON graph_sources(profileId,documentId);
      CREATE TABLE IF NOT EXISTS mentions(profileId TEXT,entityId TEXT,ref TEXT,node TEXT,isRoot INTEGER,PRIMARY KEY(profileId,ref,entityId),
        FOREIGN KEY(profileId, ref) REFERENCES graph_sources(profileId,ref) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS mentions_by_entity ON mentions(profileId,entityId,isRoot DESC,ref);
      CREATE TABLE IF NOT EXISTS entities(id TEXT PRIMARY KEY, profileId TEXT NOT NULL,domain TEXT NOT NULL,type TEXT,name TEXT,normalizedName TEXT,aliases TEXT,attrs TEXT,sourceRef TEXT);
      CREATE INDEX IF NOT EXISTS entities_scope ON entities(profileId,domain,normalizedName);
      CREATE VIRTUAL TABLE IF NOT EXISTS entity_fts USING fts5(names,tokenize='unicode61 remove_diacritics 2');
      CREATE TRIGGER IF NOT EXISTS entity_insert AFTER INSERT ON entities BEGIN INSERT INTO entity_fts(rowid,names) VALUES(new.rowid,new.normalizedName || ' ' || new.aliases); END;
      CREATE TRIGGER IF NOT EXISTS entity_delete AFTER DELETE ON entities BEGIN DELETE FROM entity_fts WHERE rowid=old.rowid; END;
      CREATE TABLE IF NOT EXISTS edges(id TEXT PRIMARY KEY,profileId TEXT,fromId TEXT,relation TEXT,toId TEXT,weight REAL,evidenceRef TEXT,attrs TEXT,
        FOREIGN KEY(profileId,evidenceRef) REFERENCES graph_sources(profileId,ref) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS edges_from ON edges(profileId,fromId);
      CREATE INDEX IF NOT EXISTS edges_to ON edges(profileId,toId);
      CREATE TABLE IF NOT EXISTS communities(id TEXT PRIMARY KEY,profileId TEXT,domain TEXT,level INTEGER,memberIds TEXT,summary TEXT,summaryModel TEXT,updatedAt TEXT,refs TEXT,baseSummary TEXT);
      CREATE INDEX IF NOT EXISTS communities_scope ON communities(profileId,domain);`)
  }
  transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); this.db.exec('COMMIT'); return result }
    catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  chunks(profile: string, doc?: string): Chunk[] {
    return this.db.prepare('SELECT c.id,c.documentId,d.domain,d.sourceKey,d.origin,d.sourceUrl,d.publishedAt,d.title,c.headingPath,c.text,c.startOffset,c.endOffset FROM chunks c JOIN documents d ON d.id=c.documentId WHERE d.profileId=?'
      + (doc ? ' AND d.id=?' : '') + ' ORDER BY d.sourceKey,c.ord').all(profile, ...doc ? [doc] : []) as unknown as Chunk[]
  }
  documentRefs(profile: string, doc: string) {
    return this.db.prepare('SELECT ref FROM graph_sources WHERE profileId=? AND documentId=?').all(profile, doc).map(r => String(r.ref))
  }
  // Caller owns the SQLite transaction. Only changed sources and their entity mentions are replaced.
  replace(profile: string, remove: string[], facts: Contribution[]) {
    const touched = new Set<string>()
    const previous = this.db.prepare('SELECT entityId FROM mentions WHERE profileId=? AND ref=?')
    const drop = this.db.prepare('DELETE FROM graph_sources WHERE profileId=? AND ref=?')
    const source = this.db.prepare('INSERT INTO graph_sources VALUES(?,?,?,?,?)')
    const mention = this.db.prepare('INSERT INTO mentions VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING')
    const edge = this.db.prepare('INSERT OR IGNORE INTO edges VALUES(?,?,?,?,?,?,?,?)')
    for (const ref of new Set([...remove, ...facts.map(f => f.hit.id)])) {
      for (const row of previous.all(profile, ref)) touched.add(String(row.entityId))
      drop.run(profile, ref)
    }
    for (const { root, hit, links, domain } of facts) {
      source.run(profile, hit.id, domain, hit.documentId || null, JSON.stringify(hit))
      const put = (n: Node, primary = false) => {
        const id = nodeId(profile, domain, n)
        mention.run(profile, id, hit.id, JSON.stringify(n), Number(primary))
        touched.add(id)
        return id
      }
      put(root, true)
      for (const link of links) {
        const from = put(link.from), to = put(link.to)
        if (from !== to) edge.run(digest(hit.id, from, link.relation, to), profile, from, link.relation, to, link.relation === 'on_date' ? 0.25 : 1, hit.id, JSON.stringify(link.quote ? { quote: link.quote } : {}))
      }
    }
    const surviving = this.db.prepare(`SELECT m.ref,m.node,s.domain FROM mentions m JOIN graph_sources s USING(profileId,ref)
      WHERE m.profileId=? AND m.entityId=? ORDER BY m.isRoot DESC,m.ref`)
    const clear = this.db.prepare('DELETE FROM entities WHERE profileId=? AND id=?')
    const insert = this.db.prepare('INSERT INTO entities VALUES(?,?,?,?,?,?,?,?,?)')
    for (const id of touched) {
      clear.run(profile, id)
      const rows = surviving.all(profile, id)
      if (!rows.length) continue
      const nodes: Node[] = rows.map(r => JSON.parse(String(r.node)))
      const first = nodes[0]
      const aliases = [...new Set(nodes.flatMap(n => [...nameAliases(n.name), ...(n.aliases || [])]))].sort()
      insert.run(id, profile, rows[0].domain, first.type, first.name, normalize(first.name), JSON.stringify(aliases), JSON.stringify(first.attrs || {}), rows[0].ref)
    }
    if (touched.size) this.cluster(profile, new Set([...remove, ...facts.map(f => f.hit.id)]))
  }
  syncDocument(profile: string, doc: string) {
    const remove = this.documentRefs(profile, doc)
    this.replace(profile, remove, this.chunks(profile, doc).map(documentFacts))
  }
  private cluster(profile: string, changedRefs: Set<string>) {
    const nodes = this.db.prepare('SELECT * FROM entities WHERE profileId=?').all(profile).map(entity)
    const edges = this.db.prepare('SELECT * FROM edges WHERE profileId=? ORDER BY id').all(profile) as unknown as Edge[]
    const groups = communities(nodes, edges)
    const old = new Set(this.db.prepare('SELECT id FROM communities WHERE profileId=?').all(profile).map(r => String(r.id)))
    const insert = this.db.prepare(`INSERT INTO communities VALUES(?,?,?,0,?,?,'extractive',?,?,?)
      ON CONFLICT(id) DO UPDATE SET summary=excluded.summary,baseSummary=excluded.baseSummary,summaryModel='extractive',updatedAt=excluded.updatedAt,refs=excluded.refs
      WHERE communities.baseSummary<>excluded.baseSummary OR communities.refs<>excluded.refs`)
    for (const g of groups) {
      insert.run(g.id, profile, g.domain, JSON.stringify(g.memberIds), g.summary, new Date().toISOString(), JSON.stringify(g.refs), g.summary)
      if (g.refs.some(ref => changedRefs.has(ref))) {
        this.db.prepare("UPDATE communities SET summary=baseSummary,summaryModel='extractive',updatedAt=? WHERE id=? AND profileId=? AND summaryModel<>'extractive'")
          .run(new Date().toISOString(), g.id, profile)
      }
      old.delete(g.id)
    }
    for (const id of old) this.db.prepare('DELETE FROM communities WHERE id=? AND profileId=?').run(id, profile)
  }
  stats(profile: string) {
    const count = (table: 'entities' | 'edges' | 'communities' | 'graph_sources') => Number(this.db.prepare('SELECT COUNT(*) AS n FROM ' + table + ' WHERE profileId=?').get(profile)!.n)
    return { entities: count('entities'), edges: count('edges'), communities: count('communities'), sources: count('graph_sources') }
  }
  entities(profile: string, q: string, domain: Domain = 'all', limit = 30): Entity[] {
    if (!q.trim()) return this.db.prepare('SELECT * FROM entities WHERE profileId=? AND ' + scope + ' ORDER BY normalizedName,id LIMIT ?').all(profile, domain, domain, limit).map(entity)
    const tokens = keywords(normalize(q)).filter(t => t.length >= 2).slice(0, 32)
    if (!tokens.length) return []
    const fts = tokens.map(t => '"' + (t.length > 5 ? t.slice(0, -1) : t) + '"*').join(' OR ')
    const candidates = this.db.prepare('SELECT entities.*,rank FROM entity_fts JOIN entities ON entities.rowid=entity_fts.rowid WHERE entity_fts MATCH ? AND profileId=? AND ' + scope + ' ORDER BY rank,normalizedName,id LIMIT 100')
      .all(fts, profile, domain, domain)
    const question = ' ' + normalize(q).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' '
    const exact = (n: Entity) => Math.max(0, ...n.aliases.map(a => question.includes(' ' + normalize(a) + ' ') ? a.length : 0))
    return candidates.map(entity).sort((a, b) => exact(b) - exact(a)).slice(0, limit)
  }
  evidence(profile: string, refs: string[]) {
    const get = this.db.prepare('SELECT hit FROM graph_sources WHERE profileId=? AND ref=?')
    return [...new Set(refs)].flatMap(ref => {
      const row = get.get(profile, ref)
      return row ? [JSON.parse(String(row.hit)) as SourceHit] : []
    })
  }
  local(profile: string, q: string, domain: Domain = 'all', limits: TraversalLimits = traversalLimits.standard) {
    const seeds = this.entities(profile, q, domain, limits.seeds)
    const nodes = new Map(seeds.map(n => [n.id, n]))
    const links = new Map<string, Edge>()
    const refs = new Set(seeds.map(n => n.sourceRef))
    const neighbor = this.db.prepare('SELECT * FROM edges WHERE profileId=? AND (fromId=? OR toId=?) ORDER BY weight DESC,relation,evidenceRef,id LIMIT ?')
    let frontier = seeds
    for (let hop = 0; hop < limits.hops; hop++) {
      const next: Entity[] = []
      for (const n of frontier) for (const edge of neighbor.all(profile, n.id, n.id, limits.branch) as unknown as Edge[]) {
        links.set(edge.id, edge)
        refs.add(edge.evidenceRef)
        const id = edge.fromId === n.id ? edge.toId : edge.fromId
        if (!nodes.has(id)) {
          const linked = entity(this.db.prepare('SELECT * FROM entities WHERE profileId=? AND id=?').get(profile, id)!)
          nodes.set(id, linked); next.push(linked); refs.add(linked.sourceRef)
        }
      }
      frontier = next
    }
    const hits = this.evidence(profile, [...refs])
    const byRef = new Map(hits.map(h => [h.id, h]))
    for (const e of links.values()) {
      const hit = byRef.get(e.evidenceRef)!
      const edges = hit.graphEdges ??= []
      edges.push({ from: nodes.get(e.fromId)!.name, relation: e.relation, to: nodes.get(e.toId)!.name, evidenceRef: hit.id })
    }
    return { entities: [...nodes.values()], edges: [...links.values()], hits }
  }
  global(profile: string, q: string, domain: Domain = 'all', limits: TraversalLimits = traversalLimits.standard) {
    const terms = keywords(normalize(q))
    const inferred = Object.entries(domains).filter(([, pattern]) => pattern.test(normalize(q))).map(([name]) => name)
    const groups = this.db.prepare('SELECT * FROM communities WHERE profileId=? AND ' + scope + ' ORDER BY baseSummary,id').all(profile, domain, domain)
    const notesOnly = /заметк|документ|notes|documents/iu.test(q)
    // Map: select matching sentences and representative primary evidence per community.
    const mapped = groups.flatMap(g => {
      const refs: string[] = JSON.parse(String(g.refs))
      const documents = refs.filter(id => !id.startsWith('module:'))
      if (notesOnly && !documents.length) return []
      const summary = String(g.summary)
      const sentences = summary.match(/[^.!?]+[.!?]*/gu)?.map(s => s.trim()).filter(Boolean) || [summary]
      const overlap = (s: string) => terms.filter(t => normalize(s).includes(t.length > 5 ? t.slice(0, -2) : t)).length
      const score = overlap(summary) + (inferred.includes(String(g.domain)) ? 3 : 0)
      if (!score && (inferred.length || !/обзор|тем[ыа]|overview|themes/iu.test(q))) return []
      const best = [...sentences].sort((a, b) => overlap(b) - overlap(a))[0]
      const partial = [...new Set([sentences[0], best, sentences[1]])].filter(Boolean).join(' ')
      const evidenceRefs = [...new Set([...documents, ...refs])]
      const hit: SourceHit = { id: 'community-' + g.id, kind: 'graph', title: 'Темы сообщества · ' + g.domain,
        text: partial + '\n' + summary, snippet: partial, read: true, evidenceRefs }
      return [{ hit, score }]
    })
    // Reduce: rank the partial answers, remove repeated summaries, retain their primary links.
    const seen = new Set<string>()
    const partials = mapped.sort((a, b) => b.score - a.score).flatMap(({ hit }) => {
      if (seen.has(hit.snippet)) return []
      seen.add(hit.snippet)
      return [hit]
    }).slice(0, limits.groups)
    const hits = this.evidence(profile, partials.flatMap(p => p.evidenceRefs!))
    return { partials, hits, answer: partials.map(p => p.snippet).join('\n') }
  }
}

