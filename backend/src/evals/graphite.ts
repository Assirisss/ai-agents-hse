import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Briefing, OrchestratorAskRequest, OrchestratorReply, OrchestratorStreamEvent } from '../../../shared/orchestrator.js'
import type { DraftConfirmation, PlanningDraft, PlanningEvent, PlanningTask } from '../../../shared/planning.js'
import { createApp } from '../app.js'
import { OrchestratorStore } from '../orchestrator/store.js'
import { SecretBox } from '../planning/secrets.js'
import { PlanningService } from '../planning/service.js'
import { PlanningStore } from '../planning/store.js'
import { addDays, localDate } from '../planning/time.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { ResearchService } from '../research/service.js'

const args = process.argv.slice(2)
assert(args.every(arg => arg === '--http'), 'Допустимый флаг: --http (локальный TCP)')
const transport = args.includes('--http') ? 'loopback' : 'fastify.inject'
const startedAt = new Date()
const timeZone = 'Europe/Moscow'
const date = localDate(startedAt, timeZone)
const eventDate = addDays(date, 1)
const profileId = 'demo-' + randomUUID()
const otherProfile = 'demo-' + randomUUID()
const directory = await mkdtemp(join(tmpdir(), 'graphite-eval-'))
const planning = new PlanningService(new PlanningStore(join(directory, 'planning.sqlite'), SecretBox.ephemeral()),
  undefined, { clock: () => startedAt })
const research = new ResearchService(new KnowledgeStore(join(directory, 'research.sqlite')), {
  external: [], graphExtract: false, graphSummarize: false, now: () => startedAt,
})
const app = createApp(undefined, {
  planning, research, orchestratorStore: new OrchestratorStore(join(directory, 'orchestrator.sqlite')), now: () => startedAt,
})

let baseUrl: string | undefined
const timings: { request: string; status: number; ms: number }[] = []
async function request(method: 'GET' | 'POST' | 'PUT', path: string, body?: object, profile = profileId, expected = 200) {
  const search = new URLSearchParams({ profileId: profile })
  const url = path + (path.includes('?') ? '&' : '?') + search
  const headers = body ? { 'content-type': 'application/json' } : undefined
  const before = performance.now()
  let response: { status: number; body: string; contentType?: string }
  if (baseUrl) {
    const res = await fetch(baseUrl + url, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000) })
    response = { status: res.status, body: await res.text(), contentType: res.headers.get('content-type') ?? undefined }
  } else {
    const res = await app.inject({ method, url, headers, payload: body })
    response = { status: res.statusCode, body: res.body, contentType: String(res.headers['content-type']) }
  }
  timings.push({ request: method + ' ' + path, status: response.status, ms: Math.round((performance.now() - before) * 10) / 10 })
  assert.equal(response.status, expected, `${method} ${path}: ${response.body.slice(0, 800)}`)
  return response
}
async function json<T>(...params: Parameters<typeof request>): Promise<T> {
  return JSON.parse((await request(...params)).body) as T
}

const briefing = (day: string) => json<Briefing>('GET', `/api/orchestrator/briefing?date=${day}&fresh=1`)
async function ask(input: OrchestratorAskRequest) {
  const reply = await json<OrchestratorReply>('POST', '/api/orchestrator/ask', { ...input, mode: 'rules' })
  assert.equal(reply.route, 'rules')
  return reply
}
const fact = (brief: Briefing, id: string) => brief.sections.flatMap(section => section.facts).find(row => row.id === id)?.value
const eventsCount = (profile = profileId) => json<{ count: number }>('GET', '/api/planning/events/local', undefined, profile)
const docs = () => json<{ id: string; title: string }[]>('GET', '/api/research/knowledge/documents')

const checks: string[] = []
let phase = 'Запуск приложения'
function passed() { checks.push(phase); console.log('✓ ' + phase) }

try {
  if (transport === 'loopback') baseUrl = await app.listen({ host: '127.0.0.1', port: 0 })
  else await app.ready()
  console.log(`${date} · ${timeZone} · ${transport} · profileId=${profileId}`)

  phase = 'Новый профиль и сводка из сохранённых данных'
  assert.deepEqual(await eventsCount(), { count: 0 })
  assert.deepEqual(await json('GET', '/api/planning/tasks'), [])
  assert.deepEqual(await docs(), [])
  await json('PUT', '/api/planning/settings', { timeZone, briefEnabled: false })
  await json('PUT', '/api/orchestrator/settings', { domains: ['planning', 'research'], telegramMorning: false, telegramDomains: [], morningTime: '08:00' })
  const taskTitle = 'Сверить ведомость датчиков'
  const task = await json<PlanningTask>('POST', '/api/planning/tasks', { title: taskTitle, due: date, durationMinutes: 20 })
  const documentTitle = 'Регламент телеметрии «Маяк»'
  const keyword = 'ЛАЗУРЬ-47'
  const document = await json<{ id: string }>('POST', '/api/research/knowledge/documents', {
    profileId, filename: 'mayak.txt', title: documentTitle,
    content: `В регламенте телеметрии «Маяк» сигнал готовности обозначается кодом ${keyword}.`,
  }, profileId, 201)
  const initial = await briefing(date)
  assert.equal(initial.date, date)
  assert.equal(initial.timeZone, timeZone)
  assert.deepEqual(initial.sections.map(section => section.domain), ['planning', 'research'])
  assert.equal(fact(initial, 'planning.due'), '1')
  assert.equal(fact(initial, 'planning.events'), '0')
  passed()

  phase = 'Составной запрос и факты из двух разделов'
  const stream = await request('POST', '/api/orchestrator/ask/stream', {
    mode: 'rules', message: 'Покажи открытые задачи и найди документ о сигнале готовности телеметрии «Маяк».',
  })
  assert.match(stream.contentType ?? '', /^application\/x-ndjson\b/)
  const records = stream.body.trim().split('\n').map(line => JSON.parse(line) as OrchestratorStreamEvent)
  const terminal = records.at(-1)
  assert(terminal?.type === 'result', `Ожидался итог NDJSON. События: ${stream.body.slice(-1500)}`)
  const combined = terminal.reply
  const expectedSteps = [['planning', 'ask_planning', 'ok'], ['research', 'research', 'ok']]
  assert.equal(combined.route, 'rules')
  assert.deepEqual(combined.steps.map(step => [step.domain, step.tool, step.status]), expectedSteps, JSON.stringify(combined.steps))
  assert.equal(records.length, 5)
  assert.deepEqual(records.slice(0, -1).map(record => record.type === 'progress' && [record.step.domain, record.step.status]),
    [['planning', 'running'], ['planning', 'ok'], ['research', 'running'], ['research', 'ok']])
  assert(combined.answer.includes(taskTitle), combined.answer)
  assert(combined.answer.includes(keyword) && combined.answer.includes(documentTitle) && combined.answer.includes(document.id), combined.answer)
  assert(!combined.modelSafeAnswer.includes(keyword), 'Цитата документа попала в историю для модели')
  assert.deepEqual(combined.drafts, [])
  const researchOnly = await ask({ message: 'Найди документ о сигнале готовности телеметрии «Маяк».' })
  assert.deepEqual(researchOnly.steps.map(step => [step.domain, step.tool, step.status]), [['research', 'research', 'ok']], JSON.stringify(researchOnly.steps))
  assert(researchOnly.answer.includes(keyword) && researchOnly.answer.includes(documentTitle), researchOnly.answer)
  assert.deepEqual(await json<PlanningTask[]>('GET', '/api/planning/tasks'), [task])
  assert.deepEqual(await eventsCount(), { count: 0 })
  assert.deepEqual((await docs()).map(row => row.id), [document.id])
  assert.deepEqual(await json('GET', '/api/research/history'), [])
  passed()

  phase = 'Календарный черновик без записи события'
  const eventTitle = 'Созвон по проверке датчиков'
  const start = `${eventDate}T11:00:00.000Z` // 14:00 Moscow (UTC+3)
  const end = `${eventDate}T11:30:00.000Z`
  const proposal = await ask({ message: `Запланируй созвон по проверке датчиков ${eventDate} с 14:00 до 14:30` })
  assert.deepEqual(proposal.steps.map(step => [step.domain, step.status]), [['planning', 'ok']], JSON.stringify(proposal))
  assert.equal(proposal.drafts.length, 1, proposal.answer)
  const [reference] = proposal.drafts
  assert.equal(reference.domain, 'planning')
  const draftPath = '/api/planning/drafts/' + reference.id
  const draft = await json<PlanningDraft>('GET', draftPath)
  assert.equal(draft.method, 'parser')
  assert.deepEqual(draft.items.map(item => [item.kind, item.title, item.start, item.end, item.missing]),
    [['event', eventTitle, start, end, []]])
  assert.deepEqual(await eventsCount(), { count: 0 })
  passed()

  phase = 'Перенаправление подтверждения в календарь и проверка другого профиля'
  const confirmationPath = draftPath + '/confirm'
  const pending = { message: 'Подтверди этот черновик', pendingDrafts: [{ domain: reference.domain, id: reference.id }] }
  const handoff = await ask(pending)
  assert.deepEqual(handoff.steps, [])
  assert.deepEqual(handoff.drafts, [reference])
  assert.deepEqual(await eventsCount(), { count: 0 })
  await request('POST', confirmationPath, {}, otherProfile, 404)
  assert.deepEqual(await eventsCount(otherProfile), { count: 0 })
  passed()

  phase = 'Подтверждение, повтор и проверка сохранённого состояния'
  const saved = await json<DraftConfirmation>('POST', confirmationPath, {})
  assert.equal(saved.created.events.length, 1)
  assert.deepEqual(saved.created.tasks, [])
  const [event] = saved.created.events
  assert.deepEqual([event.title, event.start, event.end, event.source], [eventTitle, start, end, 'parser'])
  await request('POST', confirmationPath, {}, profileId, 404)
  const afterRetry = await ask(pending)
  assert.deepEqual(afterRetry.drafts, [])
  assert.deepEqual(afterRetry.steps, [])
  assert.deepEqual(await json<PlanningEvent>('GET', '/api/planning/events/' + event.id), event)
  assert.deepEqual(await eventsCount(), { count: 1 })
  const final = await briefing(eventDate)
  assert.equal(fact(final, 'planning.events'), '1')
  assert(fact(final, 'planning.next')?.includes(eventTitle), final.text)
  passed()

  phase = 'Локальный сценарий без обращений к моделям'
  const turns = [combined, researchOnly, proposal, handoff, afterRetry]
  for (const reply of turns) {
    assert.equal(reply.trace.usage.modelCalls, 0, JSON.stringify(reply.trace))
    assert.equal(reply.trace.fallbackReason, null, JSON.stringify(reply.trace))
  }
  passed()
  console.log(JSON.stringify({ checks, profileId, date, eventDate, timeZone, transport, eventCount: 1,
    streamedEvents: records.length, modelCalls: 0, requestCount: timings.length, timings,
    traces: turns.map(({ trace }) => trace), answers: [initial.text, combined.answer, researchOnly.answer, proposal.answer, handoff.answer, final.text] }, null, 2))
} catch (error) {
  console.error(`Сбой во время проверки «${phase}». Выполнено ${checks.length} этапов.`)
  console.error(error)
  process.exitCode = 1
} finally {
  try { await app.close() }
  finally { await rm(directory, { recursive: true, force: true }) }
}
