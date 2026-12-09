import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { GraphStore } from '../graph/store.js'
import type { DocumentOrigin } from '../../../../shared/research.js'
import type { Request } from '../schema.js'
import type { SourceDocument } from '../connectors/types.js'
import { ResearchError } from '../../trends/schema.js'
import { chunkDocument, maxBytes } from './chunk.js'
import type { Embedder, EmbeddingKind } from './embed.js'
import { ExactVectorIndex, ftsQuery, IdentityReranker, rrf, type Reranker, type VectorIndex } from './retrieval.js'

type Provenance = {
  origin: DocumentOrigin; savedBy: string; sourceUrl?: string; publishedAt?: string
  researchId?: string; note?: string
}
export type DocumentInput = { profileId: string; domain: Request['domain']; origin: string; filename: string; title: string; content: string; provenance?: Provenance; automated?: boolean; signal?: AbortSignal }
type Mode = 'bm25' | 'dense' | 'rrf'
const filter = 'd.profileId = ? AND (? = \'all\' OR d.domain IN (\'all\', ?))'

export class KnowledgeStore {
  readonly graph: GraphStore
  readonly db: DatabaseSync
  private state: 'cold' | 'ready' | 'unavailable' | 'disabled'
  private retryAt = 0
  private embedding = false
  constructor(path: string, private embedder?: Embedder, private vectors: VectorIndex = new ExactVectorIndex(), private reranker: Reranker = new IdentityReranker(), private clock = () => new Date(), private allocateId: () => string = randomUUID) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    if (path !== ':memory:') chmodSync(path, 0o600)
    this.state = embedder ? 'cold' : 'disabled'
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, profileId TEXT NOT NULL, domain TEXT NOT NULL,
        title TEXT NOT NULL, origin TEXT NOT NULL, mime TEXT NOT NULL, sha256 TEXT NOT NULL, createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL, metadata TEXT NOT NULL, extractedText TEXT NOT NULL, UNIQUE(profileId,domain,sha256));
      CREATE TABLE IF NOT EXISTS origins(profileId TEXT NOT NULL, origin TEXT NOT NULL, documentId TEXT NOT NULL REFERENCES documents ON DELETE CASCADE,
        PRIMARY KEY(profileId,origin));
      CREATE TABLE IF NOT EXISTS chunks(rowid INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, documentId TEXT NOT NULL REFERENCES documents ON DELETE CASCADE, ord INTEGER NOT NULL,
        headingPath TEXT NOT NULL, text TEXT NOT NULL, contextText TEXT NOT NULL, tokenCount INTEGER NOT NULL, startOffset INTEGER NOT NULL, endOffset INTEGER NOT NULL,
        UNIQUE(documentId, ord));
      CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(contextText, tokenize='unicode61 remove_diacritics 2');
      CREATE TRIGGER IF NOT EXISTS chunk_insert AFTER INSERT ON chunks BEGIN INSERT INTO chunk_fts(rowid,contextText) VALUES(new.rowid,new.contextText); END;
      CREATE TRIGGER IF NOT EXISTS chunk_delete AFTER DELETE ON chunks BEGIN DELETE FROM chunk_fts WHERE rowid=old.rowid; END;
      CREATE TABLE IF NOT EXISTS embeddings(chunkId TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
        model TEXT NOT NULL, dim INTEGER NOT NULL, vector BLOB NOT NULL, PRIMARY KEY(chunkId,model));`)
    this.graph = new GraphStore(this.db)
    this.graph.transaction(() => {
      // The legacy origin is a file/alias key. Keep it and every chunk ID intact.
      // Column by column, so a database left by any earlier development schema still opens.
      const has = (column: string) => Boolean(this.db.prepare("SELECT 1 FROM pragma_table_info('documents') WHERE name=?").get(column))
      if (!has('sourceKey')) this.db.exec('ALTER TABLE documents RENAME COLUMN origin TO sourceKey')
      if (has('originKind') && !has('origin')) this.db.exec('ALTER TABLE documents RENAME COLUMN originKind TO origin')
      const columns: [string, string][] = [
        ['origin', "TEXT NOT NULL DEFAULT 'user' CHECK(origin IN ('user','agent','web'))"], ['savedBy', "TEXT NOT NULL DEFAULT 'user'"],
        ['sourceUrl', 'TEXT'], ['publishedAt', 'TEXT'], ['fetchedAt', 'TEXT'], ['researchId', 'TEXT'], ['note', 'TEXT'],
        ['extractedText', "TEXT NOT NULL DEFAULT ''"],
      ]
      for (const [name, type] of columns) if (!has(name)) this.db.exec(`ALTER TABLE documents ADD COLUMN ${name} ${type}`)
      if (!this.db.prepare("SELECT 1 FROM pragma_table_info('origins') WHERE name='provenance'").get()) {
        this.db.exec('ALTER TABLE origins ADD COLUMN provenance TEXT')
      }
      const legacy = this.db.prepare(`SELECT o.profileId, o.origin, d.domain, d.id FROM origins o JOIN documents d ON d.id=o.documentId
        WHERE o.origin LIKE 'upload/%'`).all()
      for (const row of legacy) {
        const key = 'upload:' + JSON.stringify([row.domain, String(row.origin).slice(7)])
        this.db.prepare('UPDATE origins SET origin=? WHERE profileId=? AND origin=?').run(key, row.profileId, row.origin)
        this.db.prepare('UPDATE documents SET sourceKey=? WHERE id=? AND sourceKey=?').run(key, row.id, row.origin)
      }
      this.db.exec(`CREATE INDEX IF NOT EXISTS knowledge_digest ON documents(profileId,sha256);
        CREATE TABLE IF NOT EXISTS research_saved_documents(profileId TEXT, researchId TEXT, documentId TEXT,
          PRIMARY KEY(profileId,researchId,documentId));
        CREATE TABLE IF NOT EXISTS knowledge_save_counts(profileId TEXT, day TEXT, saves INTEGER NOT NULL,
          PRIMARY KEY(profileId,day));`)
    })
  }
  capabilities() { return { bm25: true, dense: this.state, model: this.embedder?.model ?? null } }
  private async embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (!this.embedder || this.embedding || this.retryAt > this.clock().getTime()) return []
    this.embedding = true
    try {
      const result = await this.embedder.embed(texts, kind, signal)
      if (result.length !== texts.length || result.some(v => v.length !== this.embedder!.dim || !v.every(Number.isFinite))) throw new Error('Некорректный вектор')
      this.state = 'ready'
      return result
    } catch {
      signal?.throwIfAborted()
      this.retryAt = this.clock().getTime() + 30_000
      this.state = 'unavailable'
      return []
    } finally { this.embedding = false }
  }
  async index(input: DocumentInput) {
    const commit = await this.prepareIndex(input)
    return this.graph.transaction(commit)
  }
  // Prepare embeddings outside SQLite. The caller can then commit several documents
  // and their research snapshot in one synchronous transaction.
  async prepareIndex(input: DocumentInput) {
    input.signal?.throwIfAborted()
    const { profileId, domain, title, origin, content } = input
    if (Buffer.byteLength(content) > maxBytes) throw new ResearchError('Документ превышает 2 МиБ. Разделите файл.', 413)
    if (input.automated) {
      const today = this.clock().toISOString().slice(0, 10)
      if (this.db.prepare('SELECT 1 FROM knowledge_save_counts WHERE profileId=? AND day=? AND saves>=50').get(profileId, today)) {
        throw new ResearchError('Исчерпан суточный лимит сохранений профиля.', 429)
      }
    }
    const provenance = input.provenance ?? { origin: 'user', savedBy: 'user' }
    const sha = createHash('sha256').update(content).digest('hex')
    const { mime, chunks, normalized } = chunkDocument(input.filename, content)
    const date = this.clock().toISOString()
    const context = chunks.map(chunk => [title, chunk.headingPath, date.slice(0, 10), chunk.text].filter(Boolean).join('\n'))
    const duplicate = () => this.db.prepare(`SELECT id,title,mime,sourceKey FROM documents WHERE profileId=? AND sha256=?
      AND (domain=? OR (origin='web' AND ?='web')) ORDER BY (domain=?) DESC, id LIMIT 1`)
      .get(profileId, sha, domain, provenance.origin, domain)
    const existing = duplicate()
    const hasVectors = (id: string) => this.embedder && this.db.prepare(`SELECT 1 FROM embeddings e JOIN chunks c ON c.id=e.chunkId
      WHERE c.documentId=? AND e.model=? AND e.dim=? LIMIT 1`).get(id, this.embedder.model, this.embedder.dim)
    const vectors: Float32Array[] = []
    if (this.embedder && (!existing || existing.title !== title || !hasVectors(String(existing.id)))) {
      for (let i = 0; i < context.length && this.embedder; i += 16) {
        const batch = await this.embed(context.slice(i, i + 16), 'passage', input.signal)
        if (!batch.length) break
        vectors.push(...batch)
      }
    }
    // No awaits inside the transaction. Recheck identities after model I/O.
    return () => {
      input.signal?.throwIfAborted()
      const savedAt = this.clock().toISOString()
      const same = duplicate()
      const previous = this.db.prepare('SELECT documentId FROM origins WHERE profileId=? AND origin=?').get(profileId, origin)
      const oldId = previous ? String(previous.documentId) : undefined
      const aliases = oldId ? Number(this.db.prepare('SELECT count(*) AS n FROM origins WHERE documentId=?').get(oldId)?.n) : 0
      const docId = same ? String(same.id) : aliases === 1 && oldId ? oldId : this.allocateId()
      if (provenance.researchId) {
        this.db.prepare('INSERT OR IGNORE INTO research_saved_documents VALUES(?,?,?)').run(profileId, provenance.researchId, docId)
        const count = this.db.prepare('SELECT count(*) AS n FROM research_saved_documents WHERE profileId=? AND researchId=?').get(profileId, provenance.researchId)
        if (Number(count!.n) > 3) throw new ResearchError('Лимит исследования — три документа.', 429)
      }
      if (input.automated) {
        const changed = this.db.prepare(`INSERT INTO knowledge_save_counts VALUES(?,?,1) ON CONFLICT(profileId,day)
          DO UPDATE SET saves=saves+1 WHERE saves<50`).run(profileId, savedAt.slice(0, 10))
        if (!changed.changes) throw new ResearchError('Исчерпан суточный лимит сохранений профиля.', 429)
      }
      const reindex = !same || (same.sourceKey === origin &&
        (same.title !== title || same.mime !== mime || (vectors.length === chunks.length && !hasVectors(docId))))
      if (reindex) {
        this.db.prepare(`INSERT INTO documents(id,profileId,domain,title,sourceKey,mime,sha256,createdAt,updatedAt,metadata,extractedText) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
          title=excluded.title, sourceKey=excluded.sourceKey, domain=excluded.domain, mime=excluded.mime, sha256=excluded.sha256, updatedAt=excluded.updatedAt, metadata=excluded.metadata, extractedText=excluded.extractedText`)
          .run(docId, profileId, domain, title, origin, mime, sha, savedAt, savedAt, JSON.stringify({ filename: input.filename, ...(provenance.sourceUrl && { sourceDomain: new URL(provenance.sourceUrl).hostname }) }), normalized)
        this.db.prepare(`UPDATE documents SET origin=?,savedBy=?,sourceUrl=?,publishedAt=?,researchId=?,note=?,fetchedAt=? WHERE id=?`)
          .run(provenance.origin, provenance.savedBy, provenance.sourceUrl ?? null, provenance.publishedAt ?? null,
            provenance.researchId ?? null, provenance.note ?? null, provenance.origin === 'web' ? savedAt : null, docId)
        this.db.prepare('DELETE FROM chunks WHERE documentId=?').run(docId)
        const insert = this.db.prepare('INSERT INTO chunks(id,documentId,ord,headingPath,text,contextText,tokenCount,startOffset,endOffset) VALUES(?,?,?,?,?,?,?,?,?)')
        const embed = this.db.prepare('INSERT INTO embeddings VALUES(?,?,?,?)')
        chunks.forEach((chunk, i) => {
          const id = docId + '-' + i
          insert.run(id, docId, i, chunk.headingPath, chunk.text, context[i], chunk.tokenCount, chunk.startOffset, chunk.endOffset)
          if (this.embedder && vectors.length === chunks.length) embed.run(id, this.embedder.model, this.embedder.dim, Buffer.from(vectors[i].buffer as ArrayBuffer, vectors[i].byteOffset, vectors[i].byteLength))
        })
      }
      if (!reindex && provenance.origin === 'web') this.db.prepare('UPDATE documents SET fetchedAt=? WHERE id=?').run(savedAt, docId)
      this.db.prepare(`INSERT INTO origins(profileId,origin,documentId,provenance) VALUES(?,?,?,?) ON CONFLICT(profileId,origin)
        DO UPDATE SET documentId=excluded.documentId,provenance=excluded.provenance`)
        .run(profileId, origin, docId, JSON.stringify({ ...provenance, fetchedAt: provenance.origin === 'web' ? savedAt : null }))
      if (oldId && oldId !== docId) {
        this.db.prepare('DELETE FROM documents WHERE id=? AND NOT EXISTS(SELECT 1 FROM origins WHERE documentId=?)').run(oldId, oldId)
        // When the primary URL changes content, its old mirrors keep their own citation.
        const alias = this.db.prepare('SELECT origin,provenance FROM origins WHERE documentId=? ORDER BY origin LIMIT 1').get(oldId)
        if (alias) {
          const p = JSON.parse(String(alias.provenance ?? '{}')) as Partial<Provenance> & { fetchedAt?: string }
          this.db.prepare(`UPDATE documents SET sourceKey=?,origin=?,savedBy=?,sourceUrl=?,publishedAt=?,fetchedAt=?,researchId=?,note=?,
            metadata=json_set(metadata,'$.sourceDomain',?) WHERE id=? AND sourceKey=?`)
            .run(alias.origin, p.origin ?? 'user', p.savedBy ?? 'user', p.sourceUrl ?? null, p.publishedAt ?? null, p.fetchedAt ?? null,
              p.researchId ?? null, p.note ?? null, p.sourceUrl ? new URL(p.sourceUrl).hostname : null, oldId, origin)
        }
      }
      if (reindex || !this.graph.documentRefs(profileId, docId).length) this.graph.syncDocument(profileId, docId)
      if (oldId && oldId !== docId) this.graph.syncDocument(profileId, oldId)
      return { id: docId, deduplicated: !!same && !reindex }
    }
  }

  list(profileId: string, origin?: DocumentOrigin) {
    return this.db.prepare('SELECT id,profileId,domain,title,origin,savedBy,sourceUrl,publishedAt,fetchedAt,researchId,note,mime,sha256,createdAt,updatedAt,metadata FROM documents WHERE profileId=? AND (? IS NULL OR origin=?) ORDER BY updatedAt DESC,id')
      .all(profileId, origin ?? null, origin ?? null).map(row => ({ ...row, metadata: JSON.parse(String(row.metadata)) }))
  }
  remove(profileId: string, id: string) {
    this.graph.transaction(() => {
      if (!this.db.prepare('DELETE FROM documents WHERE profileId=? AND id=?').run(profileId, id).changes) throw new ResearchError('Документ не найден в профиле.', 404)
      this.graph.syncDocument(profileId, id)
    })
  }
  async search(query: string, profileId: string, domain: Request['domain'], limit = 6, mode: Mode = 'rrf', coldAllowed = true, signal?: AbortSignal): Promise<SourceDocument[]> {
    signal?.throwIfAborted()
    const args = [profileId, domain, domain]
    const match = ftsQuery(query)
    const bm25 = mode !== 'dense' && match ? this.db.prepare(`SELECT c.id FROM chunk_fts
      JOIN chunks c ON c.rowid=chunk_fts.rowid JOIN documents d ON d.id=c.documentId
      WHERE chunk_fts MATCH ? AND ${filter} ORDER BY rank,d.sourceKey,c.ord LIMIT 30`).all(match, ...args).map(row => String(row.id)) : []
    let dense: string[] = []
    if (mode !== 'bm25' && this.embedder && (coldAllowed || this.state === 'ready')) {
      const sql = `FROM embeddings e JOIN chunks c ON c.id=e.chunkId JOIN documents d ON d.id=c.documentId WHERE ${filter} AND e.model=? AND e.dim=?`
      const scope = [...args, this.embedder.model, this.embedder.dim]
      if (coldAllowed && !this.embedding && this.clock().getTime() >= this.retryAt) {
        const missing = this.db.prepare(`SELECT c.id,c.contextText FROM chunks c JOIN documents d ON d.id=c.documentId
          WHERE ${filter} AND NOT EXISTS(SELECT 1 FROM embeddings e WHERE e.chunkId=c.id AND e.model=? AND e.dim=?) LIMIT 16`).all(...scope)
        if (missing.length) {
          const batch = await this.embed(missing.map(r => String(r.contextText)), 'passage', signal)
          signal?.throwIfAborted()
          const insert = this.db.prepare('INSERT OR IGNORE INTO embeddings SELECT id,?,?,? FROM chunks WHERE id=? AND contextText=?')
          batch.forEach((v, i) => insert.run(this.embedder!.model, v.length, Buffer.from(v.buffer, v.byteOffset, v.byteLength), missing[i].id, missing[i].contextText))
        }
      }
      if (this.db.prepare('SELECT 1 ' + sql + ' LIMIT 1').get(...scope)) {
        const [vector] = await this.embed([query], 'query', signal)
        signal?.throwIfAborted()
        if (vector) dense = this.vectors.rank(vector, this.db.prepare('SELECT c.id,e.vector ' + sql + ' ORDER BY d.sourceKey,c.ord').iterate(...scope) as Iterable<{ id: string; vector: Uint8Array }>, 30)
      }
    }
    const ids = await this.reranker.rank(query, rrf(bm25, dense))
    signal?.throwIfAborted()
    const get = this.db.prepare(`SELECT c.*,d.title,d.sourceKey,d.origin,d.sourceUrl,d.publishedAt FROM chunks c JOIN documents d ON d.id=c.documentId WHERE c.id=? AND ${filter}`)
    const neighbor = this.db.prepare('SELECT text,startOffset,endOffset FROM chunks WHERE documentId=? AND ord=? AND headingPath=?')
    const span = this.db.prepare('SELECT extractedText FROM documents WHERE id=? AND profileId=?')
    return ids.slice(0, limit).flatMap(id => {
      const row = get.get(id, ...args)
      if (!row) return []
      const next = neighbor.get(row.documentId, Number(row.ord) + 1, row.headingPath)
      const prev = !next && neighbor.get(row.documentId, Number(row.ord) - 1, row.headingPath)
      const first = prev || row
      const last = next || row
      const extracted = prev || next ? String(span.get(row.documentId, profileId)!.extractedText) : ''
      // Legacy rows can lack extractedText. Chunks overlap; preserve offsets by removing that overlap.
      const gap = Number(last.startOffset) - Number(first.endOffset)
      const reconstructed = first === last ? String(first.text) :
        String(first.text) + (gap > 0 ? ' '.repeat(gap) : '') + String(last.text).slice(Math.max(0, -gap))
      const text = extracted ? extracted.slice(Number(first.startOffset), Number(last.endOffset)) : reconstructed
      return [{ id, kind: 'knowledge' as const, title: String(row.title), documentId: String(row.documentId),
        origin: row.origin as DocumentOrigin, ...(row.origin === 'web' && row.sourceUrl ? { url: String(row.sourceUrl) } : {}), ...(row.publishedAt ? { publishedAt: String(row.publishedAt) } : {}),
        location: [row.sourceUrl || (row.origin === 'agent' ? row.title : row.sourceKey), row.headingPath].filter(Boolean).join(' · '), startOffset: Number(first.startOffset), endOffset: Number(last.endOffset),
        snippet: String(row.text).slice(0, 500), text, read: true }]
    })
  }
  close() { this.db.close() }
}
