import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../app.js'
import { ResearchService } from '../research/service.js'
import { KnowledgeStore } from '../research/knowledge/store.js'

test('research HTTP upload, profile isolation, snapshots, followup, capabilities, deletion and route-local limit', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [] })
  const app = createApp(undefined, { research: service })
  t.after(() => app.close())
  const docs = '/api/research/knowledge/documents'
  const payload = { profileId: 'alice', filename: 'rules.md', content: 'Правило архива действует три дня.\n\n' + 'Приложение. '.repeat(900) }
  const upload = await app.inject({ method: 'POST', url: docs, payload })
  assert.equal(upload.statusCode, 201, upload.body)
  const id = upload.json().id
  assert.equal((await app.inject({ method: 'POST', url: docs, payload })).statusCode, 200)
  assert.equal((await app.inject(docs + '?profileId=alice')).json()[0].id, id)
  assert.deepEqual((await app.inject(docs + '?profileId=bob')).json(), [])
  assert.equal((await app.inject({ method: 'DELETE', url: docs + '/' + id + '?profileId=bob' })).statusCode, 404)
  const first = await app.inject({ method: 'POST', url: '/api/research', payload: { question: 'Правило архива?', profileId: 'alice', depth: 'quick', sources: ['knowledge'] } })
  assert.equal(first.statusCode, 200, first.body)
  const result = first.json()
  assert.equal(result.status, 'completed')
  const url = '/api/research/' + result.researchId
  assert.equal((await app.inject(url + '?profileId=alice')).json().answer, result.answer)
  assert.equal((await app.inject(url)).statusCode, 404)
  const src = url + '/sources/' + result.sources[0].id
  assert.ok((await app.inject(src + '?profileId=alice')).json().text.length > 500)
  assert.equal((await app.inject(src + '?profileId=bob')).statusCode, 404)
  assert.equal((await app.inject(url + '/sources/missing?profileId=alice')).statusCode, 404)
  const follow = await app.inject({ method: 'POST', url: url + '/followup', payload: { question: 'Сколько дней?', profileId: 'alice' } })
  assert.equal(follow.statusCode, 200, follow.body)
  assert.equal(follow.json().metrics.searches, 0)
  assert.equal((await app.inject('/api/research/capabilities')).json().retrieval.dense, 'disabled')
  assert.equal((await app.inject({ method: 'DELETE', url: docs + '/' + id + '?profileId=alice' })).statusCode, 204)
  assert.deepEqual((await app.inject(docs + '?profileId=alice')).json(), [])
  assert.equal((await app.inject({ method: 'POST', url: '/api/research', payload: { question: 'x'.repeat(501) } })).statusCode, 400)
  assert.equal((await app.inject({ method: 'POST', url: '/api/research', payload: { question: 'x'.repeat(9000) } })).statusCode, 413)
  assert.equal((await app.inject({ method: 'POST', url: docs, payload: { ...payload, content: 'x'.repeat(2 * 1024 * 1024) } })).statusCode, 413)
  assert.equal((await app.inject({ method: 'POST', url: docs, payload: { ...payload, filename: 'file.pdf' } })).statusCode, 400)
})

test('research history lists the latest 30 saved snapshots per profile and deletion removes all access', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [], now: () => new Date('2026-10-20') })
  const app = createApp(undefined, { research: service })
  t.after(() => app.close())
  const base = '/api/research'
  const run = async (question: string, profileId = 'alice', remember = true) => {
    const res = await app.inject({ method: 'POST', url: base, payload: { question, profileId, remember, sources: [] } })
    assert.equal(res.statusCode, 200, res.body)
    return res.json()
  }
  for (let i = 0; i < 30; i++) await run('Вопрос ' + i)
  const last = await run('Последний вопрос')
  const temp = await run('Временный вопрос', 'alice', false)
  await run('Чужой вопрос', 'bob')
  const history = (await app.inject(base + '/history?profileId=alice')).json()
  assert.equal(history.length, 30)
  assert.deepEqual(history[0], { researchId: last.researchId, question: last.question, mode: 'answer', createdAt: last.createdAt, status: last.status })
  assert.equal(history.at(-1).question, 'Вопрос 1')
  const url = base + '/' + last.researchId
  assert.equal((await app.inject({ method: 'DELETE', url: url + '?profileId=bob' })).statusCode, 404)
  assert.equal((await app.inject({ method: 'DELETE', url: url + '?profileId=alice' })).statusCode, 204)
  assert.equal((await app.inject(url + '?profileId=alice')).statusCode, 404)
  assert.equal((await app.inject({ method: 'POST', url: url + '/followup', payload: { profileId: 'alice', question: 'Ещё?' } })).statusCode, 404)
  assert.equal((await app.inject(base + '/history?profileId=alice')).json().at(-1).question, 'Вопрос 0')
  assert.equal((await app.inject({ method: 'DELETE', url: base + '/' + temp.researchId + '?profileId=alice' })).statusCode, 204)
  assert.throws(() => service.getResult(temp.researchId, 'alice'))
})

test('research profile aliases round-trip edits through the legacy API for the same profile', async t => {
  const app = createApp()
  t.after(() => app.close())
  const alias = '/api/research/profile?profileId=alice'
  const legacy = '/api/trends/profiles/alice'
  for (const [from, to] of [[alias, legacy], [legacy, alias]]) {
    const updated = await app.inject({ method: 'PUT', url: from, payload: { interests: [from], excludedTopics: ['реклама'] } })
    assert.equal(updated.statusCode, 200, updated.body)
    assert.deepEqual((await app.inject(to)).json(), updated.json())
  }
  assert.deepEqual((await app.inject('/api/research/profile')).json().interests, [])
  for (const payload of [{ question: 'X', mode: 'answer', windowDays: 7 }, { question: 'X', mode: 'trends', windowDays: 31 },
    { question: 'X', mode: 'trends', windowDays: 0 }, { question: 'X', mode: 'demo' }]) {
    assert.equal((await app.inject({ method: 'POST', url: '/api/research', payload })).statusCode, 400)
  }
})

test('older research snapshots acquire mode, question and timestamp on read and in history', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [] })
  t.after(() => service.close())
  const input = { question: 'Старое исследование', sources: [] }
  const result = await service.research(input)
  service.knowledge.db.prepare(`UPDATE research_results SET snapshot=json_remove(snapshot,
    '$.result.createdAt', '$.result.mode', '$.result.question', '$.request.mode') WHERE id=?`).run(result.researchId)
  assert.deepEqual(service.getResult(result.researchId), result)
  assert.equal(service.history()[0].mode, 'answer')
  assert.equal((await service.followup(result.researchId, 'Уточнение')).mode, 'answer')
})

test('research over a real socket is not cancelled once the request body is read, but is when the client leaves', async t => {
  const service = new ResearchService(new KnowledgeStore(':memory:'), { external: [] })
  const signals: AbortSignal[] = []
  service.research = async (_input: unknown, runtime: { signal?: AbortSignal } = {}) => {
    signals.push(runtime.signal!)
    await new Promise(resolve => setTimeout(resolve, 150))
    runtime.signal?.throwIfAborted()
    return { ok: true } as never
  }
  const app = createApp(undefined, { research: service })
  t.after(() => app.close())
  const address = await app.listen({ port: 0, host: '127.0.0.1' })
  const body = JSON.stringify({ question: 'Правило архива?', profileId: 'alice' })
  const ok = await fetch(address + '/api/research', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
  assert.equal(ok.status, 200, await ok.clone().text())
  assert.deepEqual(await ok.json(), { ok: true })
  const controller = new AbortController()
  const left = fetch(address + '/api/research', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: controller.signal }).catch(() => undefined)
  await new Promise(resolve => setTimeout(resolve, 50))
  controller.abort()
  await left
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(signals[1].aborted, true)
})
