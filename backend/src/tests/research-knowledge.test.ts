import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chunkDocument, maxBytes } from '../research/knowledge/chunk.js'
import { ftsQuery, rrf } from '../research/knowledge/retrieval.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { HashingEmbedder, OllamaEmbedder } from '../research/knowledge/embed.js'
import { indexFiles } from '../research/knowledge/files.js'

const doc = { filename: 'a.md', origin: 'a', profileId: 'alice', domain: 'health' as const, title: 'Дневник', content: '# Сон\nДневник сна фиксирует время засыпания.' }
test('structural boundaries preserve paragraphs, literal offsets and local overlap', () => {
  const paragraph = 'Восстановление требует времени. '.repeat(30)
  const { chunks, normalized } = chunkDocument('note.md', '# Глава\n## Подраздел\n' + (paragraph + '\n\n').repeat(4) + '\n# Итог\nКороткий итог.')
  assert.ok(chunks.length > 3)
  assert.deepEqual(new Set(chunks.map(c => c.headingPath)), new Set(['Глава / Подраздел', 'Итог']))
  for (const c of chunks) { assert.equal(normalized.slice(c.startOffset, c.endOffset), c.text); assert.ok(c.tokenCount <= 360) }
  assert.ok(chunks[0].endOffset > chunks[1].startOffset)
  assert.ok(chunks.at(-2)!.endOffset < chunks.at(-1)!.startOffset)
  assert.equal(chunks.at(-1)!.text, 'Короткий итог.')
})
test('HTML headings, quoted multiline CSV and individual JSON records', () => {
  const html = chunkDocument('x.html', '<h1>Проект</h1><h2>План</h2><script>private</script><p>Первый шаг</p>')
  assert.equal(html.chunks[0].headingPath, 'Проект / План')
  assert.equal(html.chunks[0].text, 'Первый шаг')
  const csv = chunkDocument('x.csv', 'имя,описание\na,"два\nабзаца"\nb,"слово ""кавычки"""')
  assert.equal(csv.chunks.length, 3)
  assert.equal(csv.chunks[1].text, 'a,"два\nабзаца"')
  assert.deepEqual(chunkDocument('x.json', '[{"a":1},{"b":2}]').chunks.map(c => c.text), ['{"a":1}', '{"b":2}'])
  assert.equal(chunkDocument('x.pdf', 'Extracted text').mime, 'application/pdf')
  assert.throws(() => chunkDocument('x.exe', 'str'), /не поддерживается/)
})
test('literal FTS queries and reciprocal ranks', async t => {
  assert.equal(ftsQuery('"), foo OR NEAR* -привет'), '"foo" OR "or" OR "near" OR "привет"')
  assert.deepEqual(rrf(['a', 'b'], ['c', 'b']), ['b', 'a', 'c'])
  const kb = new KnowledgeStore(':memory:')
  t.after(() => kb.close())
  await kb.index(doc)
  assert.equal((await kb.search('") OR сна NEAR(', 'alice', 'health'))[0].title, 'Дневник')
  assert.deepEqual(await kb.search('*"()', 'alice', 'health'), [])
})
test('both candidate sets apply scope before top-30 and expand one neighbor with exact offsets', async t => {
  const kb = new KnowledgeStore(':memory:', new HashingEmbedder())
  t.after(() => kb.close())
  const content = '# Раздел\n' + 'Уникальный код SLP72. '.repeat(120) + '\n# Другой\nСосед другой главы.'
  const own = await kb.index({ ...doc, content })
  for (let i = 0; i < 31; i++) await kb.index({ ...doc, profileId: 'bob', origin: String(i), content: 'SLP72 ' + i })
  await kb.index({ ...doc, domain: 'finance', origin: 'money', content: 'SLP72' })
  for (const mode of ['bm25', 'dense', 'rrf'] as const) {
    const hits = await kb.search('SLP72', 'alice', 'health', 2, mode)
    assert.ok(hits.length)
    assert.ok(hits.every(h => h.documentId === own.id))
    const h = hits[0]
    assert.equal(content.slice(h.startOffset, h.endOffset), h.text)
    assert.ok(h.text.length > 1440)
    assert.ok(!h.text.includes('Другой'))
  }
})
test('deduplication, changed origin, alias split, stale FTS rows and cascading vector deletion', async t => {
  const kb = new KnowledgeStore(':memory:', new HashingEmbedder())
  t.after(() => kb.close())
  const first = await kb.index(doc)
  assert.deepEqual(await kb.index(doc), { id: first.id, deduplicated: true })
  assert.equal((await kb.index({ ...doc, origin: 'alias' })).id, first.id)
  const changed = await kb.index({ ...doc, content: 'Новый документ про бег.' })
  assert.notEqual(changed.id, first.id)
  assert.equal(kb.list('alice').length, 2)
  assert.equal((await kb.index({ ...doc, content: 'Новый протокол плавания.' })).id, changed.id)
  assert.equal((await kb.search('бег', 'alice', 'all', 3, 'bm25')).length, 0)
  assert.throws(() => kb.remove('bob', first.id))
  for (const id of [first.id, changed.id]) kb.remove('alice', id)
  for (const table of ['documents', 'chunks', 'chunk_fts', 'embeddings', 'origins'])
    assert.equal(kb.db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n, 0)
})
test('failure of lazy embedding leaves searchable FTS and explicit capability', async t => {
  const kb = new KnowledgeStore(':memory:', { model: 'broken', dim: 2, embed: async () => { throw new Error('offline') } })
  t.after(() => kb.close())
  await kb.index(doc)
  assert.equal(kb.capabilities().dense, 'unavailable')
  assert.ok((await kb.search('Дневник', 'alice', 'all')).length)
})
test('Ollama sends a batch to local /api/embed and normalizes output', async () => {
  const embedder = new OllamaEmbedder('bge-m3', undefined, async (url, init) => {
    assert.equal(String(url), 'http://127.0.0.1:11434/api/embed')
    assert.deepEqual(JSON.parse(String(init?.body)).input, ['ключ'])
    return Response.json({ embeddings: [Array(1024).fill(0.5)] })
  })
  assert.equal((await embedder.embed(['ключ']))[0][0], 1 / 32)
  assert.throws(() => new OllamaEmbedder('bge-m3', 'https://external.example'))
})
test('CLI refuses traversal, symlink escape and oversize input; walk skips links', async t => {
  const base = await mkdtemp(join(tmpdir(), 'research-files-'))
  const root = join(base, 'root')
  const kb = new KnowledgeStore(':memory:')
  t.after(async () => { kb.close(); await rm(base, { recursive: true, force: true }) })
  await mkdir(root)
  await writeFile(join(root, 'a.txt'), 'Один файл')
  await writeFile(join(base, 'secret.txt'), 'Нельзя читать')
  await symlink(join(base, 'secret.txt'), join(root, 'link.txt'))
  // macOS TMPDIR may itself be a system symlink.
  const { realpath } = await import('node:fs/promises')
  const canonical = await realpath(root)
  const run = (files: string[]) => indexFiles(kb, [canonical], files, 'alice', 'all')
  assert.equal((await run([])).length, 1)
  await assert.rejects(run([join(canonical, '..', 'secret.txt')]), /корней/)
  await assert.rejects(run([join(canonical, 'link.txt')]), /ссылка/)
  await writeFile(join(root, 'large.txt'), Buffer.alloc(maxBytes + 1))
  await assert.rejects(run([join(canonical, 'large.txt')]), /2 МиБ/)
})

test('a database left by an earlier development schema opens and migrates column by column', async () => {
  const base = await mkdtemp(join(tmpdir(), 'research-legacy-'))
  const path = join(base, 'legacy.sqlite')
  const { DatabaseSync } = await import('node:sqlite')
  const legacy = new DatabaseSync(path)
  // Shape seen in a real dev database: file key in `origin`, kind in `originKind`, no extractedText.
  legacy.exec(`CREATE TABLE documents(id TEXT PRIMARY KEY, profileId TEXT NOT NULL, domain TEXT NOT NULL, title TEXT NOT NULL, origin TEXT NOT NULL,
    mime TEXT NOT NULL, sha256 TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, metadata TEXT NOT NULL,
    originKind TEXT NOT NULL DEFAULT 'user', savedBy TEXT NOT NULL DEFAULT 'user', sourceUrl TEXT, publishedAt TEXT, fetchedAt TEXT, researchId TEXT, note TEXT,
    UNIQUE(profileId,domain,sha256))`)
  legacy.close()
  try {
    const store = new KnowledgeStore(path)
    const columns = new DatabaseSync(path).prepare("SELECT name FROM pragma_table_info('documents')").all().map(row => String(row.name))
    for (const name of ['sourceKey', 'origin', 'savedBy', 'extractedText']) assert.ok(columns.includes(name), name)
    assert.ok(!columns.includes('originKind'))
    assert.ok(store)
  } finally { await rm(base, { recursive: true, force: true }) }
})
