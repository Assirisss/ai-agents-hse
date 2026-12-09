import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from '../app.js'
import { ResearchService } from '../research/service.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { HashingEmbedder } from '../research/knowledge/embed.js'
import { createResearchTools } from '../research/tool.js'
import { createSectionResearchTool, createSectionResearchTools } from '../research/section-tool.js'
import type { SourceHit, SourceConnector } from '../research/connectors/types.js'
import type { ResearchPlanner } from '../trends/planner.js'

const scope = { profileId: 'alice', caller: 'library_agent' }
const question = 'Как работает архив?'
const note = 'Регламент пригодится для следующих вопросов об архиве.'
const text = 'Архив хранит копию документа семь лет. Проверка включает контрольную сумму.'
const article: SourceHit = { id: 'original', kind: 'web', title: 'Регламент архива',
  url: 'https://library.example/archive?utm_source=rss#section', publishedAt: '2026-12-01', snippet: 'Регламент.', read: false }
const web: SourceConnector = { kind: 'web', available: () => true, search: async () => [article],
  read: async hit => ({ ...hit, read: true, text }) }
const planner: ResearchPlanner = { async next(messages, tools) {
  const ctx = JSON.parse(messages[1].content)
  const name = tools[0].name
  let args
  if (name === 'plan_research') args = { questions: [question] }
  else if (name === 'finish_research') args = { claims: [{ text, sourceIds: [article.id], quotes: [{ sourceId: article.id, quote: text }] }] }
  else {
    assert.equal(name, 'save_to_knowledge')
    assert.equal(ctx.pages[0].sourceId, article.id)
    args = { sourceIds: [article.id], note }
  }
  return { content: '', calls: [{ name, arguments: args }] }
} }
const request = { ...scope, domain: 'planning', sources: ['web'], question }

test('a model-selected read page passes through FTS, vectors and graph, then answers a new offline question', async t => {
  let date = new Date('2026-12-01')
  const kb = new KnowledgeStore(':memory:', new HashingEmbedder(), undefined, undefined, () => date)
  const service = new ResearchService(kb, { planner, external: [web] })
  t.after(() => service.close())
  const first = await service.research(request)
  assert.equal(first.metrics.reads, 1)
  assert.ok(first.trace.some(s => s.tool === 'save_to_knowledge' && s.status === 'ok'))
  const [doc] = kb.list('alice', 'web')
  assert.deepEqual([doc.savedBy, doc.note, doc.sourceUrl, doc.researchId, doc.publishedAt, doc.fetchedAt, doc.domain],
    [scope.caller, note, 'https://library.example/archive', first.researchId, article.publishedAt, date.toISOString(), 'planning'])
  assert.equal(kb.db.prepare('SELECT extractedText FROM documents WHERE id=?').get(doc.id)?.extractedText, text)
  assert.equal(doc.metadata.sourceDomain, 'library.example')
  assert.ok(kb.db.prepare('SELECT 1 FROM embeddings').get())
  assert.equal(kb.graph.evidence('alice', kb.graph.documentRefs('alice', String(doc.id)))[0].origin, 'web')
  date = new Date('2026-12-03')
  const [,,,, saveSource] = createResearchTools(service, scope)
  assert.deepEqual(await saveSource.execute({ researchId: first.researchId, sourceId: article.id }), { id: doc.id, deduplicated: true })
  assert.equal(kb.list('alice')[0].fetchedAt, date.toISOString())
  const second = await service.research({ ...request, depth: 'quick', sources: ['knowledge'] })
  assert.equal(second.metrics.modelCalls, 0)
  assert.match(second.answer, /семь лет/)
  assert.equal(second.sources[0].origin, 'web')
  assert.equal(second.sources[0].documentId, doc.id)
  assert.deepEqual(kb.list('bob'), [])
})

test('ask proposes sources and only an explicit HTTP confirmation persists them in this profile', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { planner, external: [web] })
  const app = createApp(undefined, { research: service })
  t.after(() => app.close())
  const ask = await service.research({ ...request, saveToKnowledge: 'ask' })
  assert.deepEqual(ask.knowledgeSuggestions, [{ sourceId: article.id, note }])
  assert.deepEqual(service.knowledge.list('alice'), [])
  const ref = { researchId: ask.researchId, sourceId: article.id }
  await assert.rejects(service.saveSource(ref, scope), /пользователь/)
  const url = '/api/research/' + ask.researchId + '/sources/' + article.id + '/save'
  const save = (profileId: string) => app.inject({ method: 'POST', url: url + '?profileId=' + profileId, payload: { note } })
  assert.equal((await save('bob')).statusCode, 404)
  assert.equal((await save('alice')).statusCode, 201)
  assert.equal((await save('alice')).statusCode, 200)
  const docs = '/api/research/knowledge/documents?profileId=alice&origin='
  assert.equal((await app.inject(docs + 'web')).json()[0].savedBy, 'user')
  assert.deepEqual((await app.inject(docs + 'agent')).json(), [])
  assert.equal((await app.inject(docs + 'invalid')).statusCode, 400)
})

test('off, remember=false and a run without a model leave the index empty', async t => {
  for (const [options, model] of [[{ saveToKnowledge: 'off' }, planner], [{ remember: false }, planner], [{}, undefined]] as const) {
    const service = new ResearchService(new KnowledgeStore(':memory:'), { planner: model, external: [web] })
    t.after(() => service.close())
    const run = await service.research({ ...request, ...options })
    assert.ok(run.sources[0].read)
    assert.ok(!run.trace.some(s => s.tool === 'save_to_knowledge'))
    assert.equal(run.knowledgeSuggestions, undefined)
    assert.deepEqual(service.knowledge.list('alice'), [])
  }
})

test('save_source rejects unread, empty, aggregate, non-http, private and indexed inputs, deduplicates aliases and caps a run at three documents', async t => {
  const page = { ...article, text, read: true }
  const hits: SourceHit[] = [
    { ...page, id: 'unread', read: false }, { ...page, id: 'empty', text: '  ' },
    { ...page, id: 'aggregator', url: 'https://news.google.com/articles/id' }, { ...page, id: 'non-http', url: undefined },
    { ...page, id: 'capped-reader', text: 'x'.repeat(12_000) }, { ...page, id: 'summary', evidenceRefs: ['a'] }, { ...page, id: 'private', kind: 'modules' },
    { ...page, id: 'indexed', kind: 'knowledge', documentId: 'private-doc' }, page,
    { ...page, id: 'alias', url: 'https://library.example/mirror' },
    ...[2, 3, 4].map(i => ({ ...page, id: 'page' + i, url: 'https://example.org/' + i, text: text + i })),
  ]
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{ ...web, read: undefined, search: async () => hits }] })
  t.after(() => service.close())
  const run = await service.research(request)
  const save = (sourceId: string) => service.saveSource({ researchId: run.researchId, sourceId }, scope)
  for (const hit of hits.slice(0, 8)) await assert.rejects(save(hit.id), /прочитанную страницу/)
  const first = await save(article.id)
  assert.deepEqual(await save('alias'), { ...first, deduplicated: true })
  await Promise.all([save('page2'), save('page3')])
  await assert.rejects(save('page4'), /три документа/)
  assert.equal(service.knowledge.list('alice').length, 3)
})

test('scoped tool and section writes cannot forge actors, save a foreign source or label private prose as web evidence', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [web] })
  t.after(() => service.close())
  const run = await service.research(request)
  const [research,,, saveDoc, saveSource] = createResearchTools(service, scope)
  const [,,,, foreign] = createResearchTools(service, { ...scope, profileId: 'bob' })
  const ref = { researchId: run.researchId, sourceId: article.id }
  await assert.rejects(foreign.execute(ref), /профил/)
  const doc = { title: 'Памятка', content: 'Локальный документ описывает резервное копирование.', sourceUrl: article.url }
  for (const extra of [{ caller: 'admin' }, { profileId: 'bob' }, { origin: 'web' }, { sourceUrl: 'file:///etc/hosts' }, { content: 'я'.repeat(103000) }]) {
    await assert.rejects(saveDoc.execute({ ...doc, ...extra }))
  }
  await assert.rejects(research.execute({ question, profileId: 'bob' }))
  await assert.rejects(saveSource.execute({ ...ref, content: doc.content }))
  const privateDoc = await saveDoc.execute(doc)
  assert.equal(service.knowledge.list('alice', 'agent')[0].savedBy, scope.caller)
  const section = (profileId: string) => createSectionResearchTool(service, 'planning', profileId, AbortSignal.timeout(3000))
  await assert.rejects(section('bob').execute({ research_save_source: ref }), /профил/)
  await assert.rejects(section('alice').execute({ research_save_document: { ...doc, domain: 'finance' } }), /разделом/)
  await assert.rejects(section('alice').execute({ research_save_source: { ...ref, note: 'Личная запись календаря' } }), /публичный текст/)
  const source = await section('alice').execute({ research_save_source: ref })
  assert.notEqual(source.id, privateDoc.id)
  assert.equal(service.knowledge.list('alice', 'web')[0].savedBy, 'planning_agent')
  assert.equal(service.knowledge.db.prepare('SELECT extractedText FROM documents WHERE id=?').get(source.id)?.extractedText, text)
  const [lookup, sectionDoc, sectionSource] = createSectionResearchTools(service, 'finance', 'bob', AbortSignal.timeout(3000))
  assert.deepEqual([lookup.name, sectionDoc.name, sectionSource.name], ['research', 'research_save_document', 'research_save_source'])
  await assert.rejects(sectionSource.execute(ref), /профил/)
  const tool = section('bob')
  await tool.execute({ research_save_document: doc })
  const [local] = service.knowledge.list('bob')
  assert.deepEqual([local.origin, local.savedBy, local.domain], ['agent', 'planning_agent', 'planning'])
  assert.match(tool.text, /сохранён/)
})

test('the daily limit survives deletions and handles concurrent calls at midnight UTC', async t => {
  let day = new Date('2026-12-01T23:59:00Z')
  const kb = new KnowledgeStore(':memory:', undefined, undefined, undefined, () => day)
  const service = new ResearchService(kb, { external: [] })
  t.after(() => service.close())
  const doc = { title: 'Регламент', content: text }
  for (let i = 0; i < 49; i++) await service.saveDocument(doc, scope)
  const saves = await Promise.allSettled([service.saveDocument(doc, scope), service.saveDocument(doc, scope)])
  assert.equal(saves.filter(s => s.status === 'fulfilled').length, 1)
  kb.remove('alice', String(kb.list('alice')[0].id))
  await assert.rejects(service.saveDocument(doc, scope), /суточный лимит/)
  await service.saveDocument(doc, { ...scope, profileId: 'bob' })
  day = new Date('2026-12-02')
  await service.saveDocument(doc, scope)
  assert.equal(kb.list('alice').length, 1)
})

test('opening a legacy SQLite database preserves file identity, offsets, FTS retrieval and user provenance', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'research-origin-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'legacy.sqlite')
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE documents(id TEXT PRIMARY KEY,profileId TEXT NOT NULL,domain TEXT NOT NULL,title TEXT NOT NULL,
    origin TEXT NOT NULL,mime TEXT NOT NULL,sha256 TEXT NOT NULL,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,
    metadata TEXT NOT NULL,extractedText TEXT NOT NULL,UNIQUE(profileId,domain,sha256));
    CREATE TABLE origins(profileId TEXT,origin TEXT,documentId TEXT REFERENCES documents ON DELETE CASCADE, PRIMARY KEY(profileId,origin));
    CREATE TABLE chunks(rowid INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL,documentId TEXT REFERENCES documents ON DELETE CASCADE,
    ord INTEGER,headingPath TEXT,text TEXT,contextText TEXT,tokenCount INTEGER,startOffset INTEGER,endOffset INTEGER,UNIQUE(documentId,ord));
    CREATE VIRTUAL TABLE chunk_fts USING fts5(contextText, tokenize='unicode61 remove_diacritics 2');`)
  const sha = createHash('sha256').update(text).digest('hex')
  db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('doc', 'alice', 'all', 'Архив', '/a.txt', 'text/plain', sha, '2026-01-01', '2026-01-01', '{"filename":"a.txt"}', text)
  db.prepare('INSERT INTO origins VALUES(?,?,?)').run('alice', '/a.txt', 'doc')
  db.prepare('INSERT INTO chunks VALUES(?,?,?,?,?,?,?,?,?,?)').run(1, 'doc-0', 'doc', 0, '', text, text, 20, 0, text.length)
  db.prepare('INSERT INTO chunk_fts(rowid,contextText) VALUES(1,?)').run(text)
  db.close()
  for (let i = 0; i < 2; i++) {
    const kb = new KnowledgeStore(path)
    try {
      const [doc] = kb.list('alice', 'user')
      assert.deepEqual([doc.id, doc.savedBy, doc.sha256], ['doc', 'user', sha])
      const [hit] = await kb.search('архив', 'alice', 'all')
      assert.deepEqual([hit.id, hit.origin, hit.text, hit.location, hit.endOffset], ['doc-0', 'user', text, '/a.txt', text.length])
    } finally { kb.close() }
  }
})

test('the same canonical URL refreshes content while a SHA alias keeps the previous edition', async t => {
  const pages: SourceHit[] = [article].map(h => ({ ...h, text, read: true }))
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{ ...web, search: async () => pages.map(h => ({ ...h })) }] })
  t.after(() => service.close())
  const save = async (question: string) => {
    const run = await service.research({ ...request, question })
    return service.saveSource({ researchId: run.researchId, sourceId: article.id }, scope)
  }
  const initial = await save('Редакция первая')
  pages[0].url = 'https://library.example/archive#revision'
  pages[0].text = 'Архив хранит документ тридцать лет по обновлённому регламенту.'
  const changed = await save('Редакция вторая')
  assert.deepEqual(changed, { id: initial.id, deduplicated: false })
  pages[0].url = 'https://mirror.example/archive'
  assert.deepEqual(await save('Зеркало второй редакции'), { id: initial.id, deduplicated: true })
  pages[0].url = article.url
  pages[0].text = 'Архив хранит документ сорок лет по третьей редакции регламента.'
  const third = await save('Редакция третья')
  assert.notEqual(third.id, initial.id)
  const docs = service.knowledge.list('alice', 'web')
  assert.equal(docs.length, 2)
  assert.equal(docs.find(d => d.id === initial.id)?.sourceUrl, 'https://mirror.example/archive')
  assert.equal(docs.find(d => d.id === third.id)?.sourceUrl, 'https://library.example/archive')
})

test('a batch exceeding the remaining daily quota leaves a retrievable snapshot and no partial documents', async t => {
  const pages = [article, { ...article, id: 'b', url: 'https://library.example/b' }].map(h => ({ ...h, read: true, text: text + h.id }))
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [{ ...web, search: async () => pages }], planner: {
    async next(messages, tools, signal) {
      if (tools[0].name !== 'save_to_knowledge') return planner.next(messages, tools, signal)
      return { content: '', calls: [{ name: 'save_to_knowledge', arguments: { sourceIds: pages.map(p => p.id), note } }] }
    },
  } })
  t.after(() => service.close())
  for (let i = 0; i < 49; i++) await service.saveDocument({ title: 'Тест', content: 'Регламент.' }, scope)
  const run = await service.research(request)
  assert.equal(run.status, 'limited')
  assert.match(run.gaps.join(' '), /суточный лимит/)
  assert.deepEqual(service.getResult(run.researchId, 'alice'), run)
  assert.deepEqual(service.knowledge.list('alice', 'web'), [])
  await service.saveSource({ researchId: run.researchId, sourceId: article.id }, scope)
})

test('invalid model selections reject the whole batch before any write', async t => {
  const hits: SourceHit[] = [
    { ...article, read: true, text },
    { ...article, id: 'unread' },
    { ...article, id: 'aggregator', read: true, text, url: 'https://news.google.com/articles/test' },
  ]
  for (const ids of [[article.id, 'unread'], [article.id, 'aggregator'], [article.id, 'other'], ['a', 'b', 'c', 'd']]) {
    const service = new ResearchService(new KnowledgeStore(':memory:'), {
      external: [{ ...web, read: undefined, search: async () => hits }],
      planner: { async next(messages, tools, signal) {
        if (tools[0].name !== 'save_to_knowledge') return planner.next(messages, tools, signal)
        return { content: '', calls: [{ name: 'save_to_knowledge', arguments: { sourceIds: ids, note } }] }
      } },
    })
    t.after(() => service.close())
    const result = await service.research(request)
    assert.ok(result.trace.some(step => step.tool === 'save_to_knowledge' && step.status === 'error'))
    assert.deepEqual(service.knowledge.list(scope.profileId), [])
  }
})

test('cancelling before the snapshot commits rolls back prepared autosaves', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:', new HashingEmbedder()), { planner, external: [web] })
  t.after(() => service.close())
  const controller = new AbortController()
  await assert.rejects(service.research(request, { signal: controller.signal,
    onProgress: step => { if (step.tool === 'save_to_knowledge') controller.abort() } }), /abort/i)
  assert.deepEqual(service.knowledge.list('alice'), [])
  assert.deepEqual(service.history('alice'), [])
})
