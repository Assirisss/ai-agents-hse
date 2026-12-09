import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApp } from '../app.js'
import { FinanceService } from '../finance/service.js'
import { FinanceChatService } from '../finance/chat.js'
import { MemoryFinanceStore } from '../finance/store.js'
import { PlanningService } from '../planning/service.js'
import type { ToolModel } from '../planning/model.js'
import { SecretBox } from '../planning/secrets.js'
import { PlanningStore } from '../planning/store.js'
import { ResearchService } from '../research/service.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { createSectionResearchTool } from '../research/section-tool.js'
import { requestSchema } from '../research/schema.js'
import type { ResearchPlanner } from '../trends/planner.js'
import type { ResearchRequest, ResearchResult } from '../../../shared/research.js'

const publicTopic = 'Какие сейчас ставки по банковским вкладам?'
const privateData = '238750 рублей, операция «Секретный магазин», дневник сна 3 часа'
const url = 'https://publisher.example/deposits'
const sourceId = 'article-123'
const claim = 'Банк опубликовал условия вклада.'
const result: ResearchResult = {
  researchId: randomUUID(), mode: 'answer', question: publicTopic, createdAt: new Date().toISOString(), status: 'completed',
  answer: claim + ' [' + sourceId + ']', claims: [{ text: claim, sourceIds: [sourceId], quotes: [{ sourceId, quote: claim }] }],
  sources: [{ id: sourceId, kind: 'web', title: 'Условия', url, read: true, snippet: 'Полный текст источника' },
    { id: 'unused', kind: 'web', title: 'Другой источник', url: 'https://unused.example', read: false, snippet: '' }],
  confidence: 'medium', gaps: [], stopReason: 'Достаточно', trace: [],
  metrics: { durationMs: 1, searches: 1, reads: 1, modelCalls: 0, cachedCalls: 0, promptTokens: 0, completionTokens: 0, errors: 0 },
}
class RecordingResearch extends ResearchService {
  calls: ResearchRequest[] = []
  override async research(input: unknown) {
    this.calls.push(requestSchema.parse(input))
    return result
  }
}

for (const agent of ['finance', 'analysis', 'planning'] as const) {
  for (const enabled of [true, false]) {
    test(`${agent} tool loop ${enabled ? 'delegates once with scoped citations' : 'keeps research unavailable'}`, async t => {
      const research = new RecordingResearch(new KnowledgeStore(':memory:'))
      if (!enabled) t.after(() => research.close())
      const offered: string[][] = [], handoffs: string[] = []
      const input = { question: privateData, publicTopic, sources: ['web'] }
      function turn(messages: { role: string; content: string }[], tools: { name: string }[]) {
        offered.push(tools.map(tool => tool.name))
        if (offered.length === 1) return { content: '', calls: ['first', 'duplicate'].map(id => ({ id, name: 'research', arguments: input })) }
        handoffs.push(...messages.filter(m => m.role === 'tool').map(m => m.content))
        return { content: 'Источник модели https://invented.example', calls: [] }
      }
      const planner: ResearchPlanner = { next: async (messages, tools) => turn(messages, tools) }
      const model: ToolModel = { model: 'fixture', provider: 'ollama', chat: async (messages, tools) => turn(messages, tools) }
      const finance = new FinanceService(new MemoryFinanceStore())
      const financeChat = new FinanceChatService(finance, planner)
      const planning = new PlanningService(new PlanningStore(':memory:', SecretBox.ephemeral()), undefined, { agentModel: model })
      const app = createApp(undefined, { research: enabled ? research : undefined, planning, finance, financeChat })
      t.after(() => app.close())
      let text: string, steps: { tool: string; status: string }[]
      if (agent === 'planning') {
        const reply = await app.inject({ method: 'POST', url: '/api/planning/assistant?profileId=alice',
          payload: { message: 'Какие сейчас ставки по вкладам? ' + privateData } })
        assert.equal(reply.statusCode, 200)
        ;({ answer: text, steps } = reply.json())
      } else {
        const message = agent === 'analysis' ? 'Почему выросли расходы? Какие сейчас ставки по вкладам?' : 'Какие сейчас ставки по вкладам?'
        const thread = await financeChat.create('alice')
        const req = { text: message + ' ' + privateData, turnId: randomUUID(), expectedRevision: 0 }
        const saved = await financeChat.send('alice', thread.id, req)
        const reply = saved.conversation.messages.at(-1)!.reply!
        ;({ text, steps } = reply)
        assert.equal(Boolean(reply.analysis), agent === 'analysis')
        if (enabled) {
          assert.equal((reply as typeof reply & { researchEvidence: { researchId: string } }).researchEvidence.researchId, result.researchId)
          assert.equal((await financeChat.send('alice', thread.id, req)).replayed, true)
        }
      }
      assert.equal(offered[0]?.includes('research'), enabled)
      const researchSteps = steps.filter(s => s.tool === 'research').map(s => s.status)
      assert.deepEqual(researchSteps, enabled ? ['ok', 'error'] : ['error', 'error'])
      assert.equal(research.calls.length, enabled ? 1 : 0)
      if (!enabled) return
      assert.equal(offered[1].includes('research'), false)
      const domain = agent === 'analysis' ? 'finance' : agent
      assert.deepEqual(research.calls[0], requestSchema.parse({ question: publicTopic, sources: ['web'], profileId: 'alice',
        domain, caller: domain + '_agent', depth: 'standard', allowPrivateToModel: false }))
      assert.match(text, /Банк опубликовал условия вклада\. \[1\]/)
      assert.ok(text.includes('Источники') && text.includes(url))
      assert.doesNotMatch(text, /invented\.example|unused\.example/)
      const handoff = handoffs.find(raw => raw.includes(claim))!
      assert.ok(handoff.includes('"claims"') && handoff.includes('"sources"'))
      assert.doesNotMatch(handoff, /Полный текст источника|metrics|trace|quotes/)
    })
  }
}

test('documents use private defaults and link to retrievable profile-scoped evidence', async t => {
  const research = new ResearchService(new KnowledgeStore(':memory:'), { external: [] })
  const model: ToolModel = { model: 'fixture', provider: 'ollama', async chat(messages) {
    return messages.some(m => m.role === 'tool') ? { content: '', calls: [] } : { content: '',
      calls: [{ id: 'lookup', name: 'research', arguments: { question: 'Что я записывал про проект Кедр?' } }] }
  } }
  const planning = new PlanningService(new PlanningStore(':memory:', SecretBox.ephemeral()), undefined, { agentModel: model })
  const app = createApp(undefined, { research, planning })
  t.after(() => app.close())
  await research.upload({ profileId: 'alice', filename: 'notes.md', content: 'Проект Кедр переходит к проверке прототипа в декабре.', domain: 'planning' })
  const reply = await planning.ask('alice', { message: 'Покажи в моих заметках задачи проекта Кедр на неделю' })
  assert.equal(reply.route, 'agent')
  assert.match(reply.answer, /проверке прототипа/)
  const ref = reply.answer.match(/\/api\/research\/[^\s]+/)![0]
  const source = await app.inject(ref)
  assert.equal(source.statusCode, 200)
  assert.match(source.json().text, /Проект Кедр/)
  assert.equal((await app.inject(ref.replace('profileId=alice', 'profileId=bob'))).statusCode, 404)
  const snapshot = research.getResult(research.history('alice')[0].researchId, 'alice')
  assert.ok(snapshot.trace.some(s => s.tool === 'search_knowledge') && snapshot.trace.some(s => s.tool === 'search_memory'))
  assert.equal(snapshot.metrics.modelCalls, 0)
  assert.equal((await planning.ask('alice', { message: 'Что у меня завтра?' })).route, 'day_plan')
  assert.equal(research.history('alice').length, 1)
})

test('privacy and budget hold on invalid arguments, failed research and RSS requests', async () => {
  const calls: unknown[] = []
  const service = { async research(input: unknown): Promise<ResearchResult> { calls.push(input); throw new Error('offline') } }
  const tool = createSectionResearchTool(service, 'planning', 'alice', AbortSignal.timeout(10000))
  for (const args of [{ sources: ['papers'] }, { sources: ['news'] }, { mode: 'trends' }, { profileId: 'bob' }]) {
    await assert.rejects(tool.execute({ question: privateData, ...args }))
  }
  assert.equal(calls.length, 0)
  await assert.rejects(tool.execute({ mode: 'trends', windowDays: 14, publicTopic: 'Тренды планирования', question: privateData }), /offline/)
  await assert.rejects(tool.execute({ question: 'Ещё один вопрос?' }), /уже вызван/)
  assert.equal(calls.length, 1)
  assert.equal(requestSchema.parse(calls[0]).windowDays, 14)
  assert.doesNotMatch(JSON.stringify(calls), /238750|Секретный|дневник сна/)
})

test('planning tool loop persists a scoped agent note through the existing research adapter', async t => {
  const research = new ResearchService(new KnowledgeStore(':memory:'), { external: [] })
  const title = 'Архив проекта Кедр'
  const content = 'Проект Кедр хранит документы в архиве пять лет.'
  const model: ToolModel = { model: 'fixture', provider: 'ollama', async chat(messages, tools) {
    if (messages.some(m => m.role === 'tool')) return { content: '', calls: [] }
    assert.ok(tools.some(tool => tool.name === 'research'))
    return { content: '', calls: [{ id: 'save', name: 'research', arguments: { research_save_document: { title, content } } }] }
  } }
  const planning = new PlanningService(new PlanningStore(':memory:', SecretBox.ephemeral()), undefined, { agentModel: model })
  const app = createApp(undefined, { research, planning })
  t.after(() => app.close())
  const reply = await planning.ask('alice', { mode: 'agent', message: 'Сохрани регламент проекта Кедр в базу знаний.' })
  assert.match(reply.answer, /Документ сохранён/)
  const [doc] = research.knowledge.list('alice', 'agent')
  assert.deepEqual([doc.title, doc.savedBy, doc.domain], [title, 'planning_agent', 'planning'])
  assert.deepEqual(research.knowledge.list('bob'), [])
})
