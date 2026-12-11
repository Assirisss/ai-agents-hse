import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { createApp } from '../app.js'
import { HealthService } from '../health/service.js'
import { HealthStore } from '../health/store.js'
import { healthAiConfiguration } from '../health/config.js'
import type { AgentMessage } from '../trends/planner.js'
import type { ResearchResult } from '../../../shared/research.js'

const date = '2026-12-09'
const signal = () => new AbortController().signal
const step = (tool: string, args: unknown) => ({ content: null, tool_calls: [{ id: 'call-' + tool, type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }] })
const walking = { name: 'Ходьба', exerciseId: 'walking', kind: 'cardio', bodyweight: false, sets: [], minutes: 20, distanceKm: null }
const plan = step('prepare_workout', { date, mode: 'suggest', targetMinutes: 20, workout: { name: 'Ходьба', location: 'home', entries: [walking] } })
const workout = { name: 'Ходьба', date, location: 'home', entries: [{ ...walking, id: 'walking-1' }] }
type WireInput = {
  messages: AgentMessage[]
  tools?: { type: string; function: { name: string; parameters: { type: string } } }[]
  parallel_tool_calls?: boolean
  response_format?: unknown
}
function fixture(responses: unknown[], limit = 100, inspect?: (input: WireInput, i: number) => void) {
  let calls = 0
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://api.runpod.ai/v2/sport-test/run')
    const input: WireInput = JSON.parse(String(init?.body)).input.openai_input
    const index = calls++
    inspect?.(input, index)
    return Response.json({ id: 'test-job', status: 'COMPLETED', output: {
      choices: [{ finish_reason: input.tools ? 'tool_calls' : 'stop', message: responses[index] }],
      usage: { prompt_tokens: 4, completion_tokens: 2 },
    } })
  }
  const config = healthAiConfiguration({ HEALTH_RUNPOD_ENDPOINT_ID: 'sport-test', HEALTH_RUNPOD_API_KEY: 'test' }, fetcher)
  const health = new HealthService(new HealthStore(), config.assistant, limit, config.planner)
  return { health, calls: () => calls }
}

test('coach learns from tools and previous draft, and explicit confirmation is profile scoped and idempotent', async t => {
  const { health, calls } = fixture([step('read_workouts', { from: date, to: date }), step('find_exercises', {}),
    plan, plan], 100, (input, i) => {
    assert.equal(input.parallel_tool_calls, false)
    assert.equal(input.response_format, undefined)
    assert.ok(input.tools?.some(t => t.type === 'function' && t.function.name === 'read_workouts' && t.function.parameters.type === 'object'))
    const last = input.messages.at(-1)!
    if (i === 1 || i === 2) {
      const call = input.messages.at(-2)!.tool_calls![0]
      assert.equal(last.role, 'tool')
      assert.equal(last.tool_call_id, call.id)
      assert.equal(call.function.name, i === 1 ? 'read_workouts' : 'find_exercises')
      assert.match(last.content, /Ходьба/)
    }
    if (i === 3) {
      assert.equal(JSON.parse(last.content).previousDraft.kind, 'workouts')
      assert.match(input.messages[1].content, /прошлую неделю/)
    }
  })
  const app = createApp(undefined, { health })
  t.after(() => app.close())
  await health.save('owner', 'workouts', workout)
  const message = 'Посмотри, как я тренировался на прошлую неделю, и предложи занятие'
  const first = await health.coach.chat('owner', { date, message }, signal())
  assert.deepEqual(first.steps.filter(row => row.tool !== 'model').map(row => row.tool), ['read_workouts', 'find_exercises', 'prepare_workout'])
  assert.ok(first.draft)
  const followup = await health.coach.chat('owner', { date, draftId: first.draft.id, message: 'Давай дома и на 20 минут', history: [{ role: 'user', content: message }] }, signal())
  assert.ok(followup.draft?.kind === 'workouts')
  assert.equal(followup.draft.targetMinutes, 20)
  assert.equal(health.store.list('owner', 'workouts').length, 1)
  const path = '/api/sport/agent/drafts/' + followup.draft.id
  assert.equal((await app.inject(path + '?profileId=demo')).statusCode, 404)
  assert.equal((await app.inject({ method: 'POST', url: path + '/confirm?profileId=demo', payload: workout })).statusCode, 404)
  const saved = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: path + '/confirm?profileId=owner', payload: workout })))
  assert.deepEqual(saved.map(item => item.statusCode), [200, 200])
  assert.equal(saved[0].json().id, saved[1].json().id)
  assert.equal(health.store.list('owner', 'workouts').length, 2)
  assert.equal(health.store.aiUsage(), 4)
  assert.equal(calls(), 4)
})

test('meal portions come from one matching product in the active profile and stream structured progress', async t => {
  const { health } = fixture([step('find_products', { query: 'творог' }), step('prepare_meal', {
    date, kind: 'snack', name: 'Творог', items: [{ productId: 'curd', grams: 200 }],
  })])
  const app = createApp(undefined, { health })
  t.after(() => app.close())
  const seed = { id: 'curd', name: 'Творог', brand: 'Тест', per100: { calories: 103, protein: 15, carbs: 4, fat: 3 } }
  health.store.ensureProfile('owner')
  health.store.ensureProfile('demo')
  health.store.save('owner', 'products', seed)
  health.store.save('demo', 'products', { ...seed, per100: { ...seed.per100, calories: 999 } })
  const res = await app.inject({ method: 'POST', url: '/api/sport/agent/chat/stream?profileId=owner', payload: { date, message: 'Съел 200 г творога' } })
  assert.match(res.headers['content-type']!, /ndjson/)
  const events = res.body.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(events.at(-1).type, 'result')
  assert.deepEqual(events.at(-1).reply.draft.nutrition, { calories: 206, protein: 30, fat: 6, carbs: 8 })
  assert.equal(health.store.list('owner', 'meals').length, 0)
})

test('photo analysis consumes one additional submission, preserves missing mass and never persists the photo', async t => {
  const { health } = fixture([step('inspect_photo', { date, mode: 'dish', kind: 'lunch' }),
    { content: JSON.stringify({ food: { name: 'Обед', components: [{ name: 'Рис', estimatedGrams: null, productId: null }], label: null }, message: '', warnings: [], questions: [] }) }],
  2, (input, i) => { if (i === 1) assert.match(JSON.stringify(input.messages), /data:image\/webp;base64,/) })
  t.after(() => health.close())
  const photo = 'data:image/png;base64,' + (await sharp({ create: { width: 3, height: 3, channels: 3, background: '#eee' } }).png().toBuffer()).toString('base64')
  const result = await health.coach.chat('owner', { date, message: '', photo }, signal())
  assert.ok(result.draft?.kind === 'meals')
  assert.equal(result.draft.food.components[0].estimatedGrams, null)
  assert.equal(result.draft.nutrition, null)
  assert.doesNotMatch(JSON.stringify(health.store.draft('owner', result.draft.id)), /base64/)
  assert.equal(health.store.aiUsage(), 2)
  await assert.rejects(health.coach.chat('owner', { date, message: 'Прогресс' }, signal()), /лимит/)
})

test('facts are sent verbatim, repetitive actions stop and aborted runs do not submit', async t => {
  const read = step('read_progress', { to: date, days: 7 })
  const { health, calls } = fixture([read, step('finish', { text: '100 тренировок', factIds: ['p0-no-data'] }), read, read])
  t.after(() => health.close())
  await assert.rejects(health.coach.chat('owner', { date, message: 'Прогресс' }, AbortSignal.abort()))
  assert.equal(calls(), 0)
  const input = { date, message: 'Какой прогресс за неделю?' }
  const reply = await health.coach.chat('owner', input, signal())
  assert.match(reply.text, /нет записей/)
  assert.doesNotMatch(reply.text, /100 тренировок/)
  assert.equal((await health.coach.chat('owner', input, signal())).status, 'limited')
  assert.equal(calls(), 4)
})

test('explicit research uses an allowlisted question and the shared deterministic reader', async t => {
  const lookup = step('research', { topic: 'protein' })
  const { health } = fixture([lookup, step('finish', { text: 'Поиск по запросу.', factIds: [] })])
  t.after(() => health.close())
  const research = t.mock.fn(async (body: unknown, runtime: unknown) => {
    assert.match(JSON.stringify(body), /пищевого белка/)
    assert.doesNotMatch(JSON.stringify(body), /secret-food/)
    assert.ok((runtime as { deterministic: boolean }).deterministic)
    return { status: 'completed', answer: 'Проверенная выдержка', sources: [
      { read: true, url: 'https://example.org/paper', title: 'Публикация' },
      { read: false, url: 'https://example.org/snippet', title: 'Сниппет' },
    ] } as ResearchResult
  })
  health.coach.research = { research }
  const reply = await health.coach.chat('owner', { date, message: 'Найди исследования про белок. secret-food' }, signal())
  assert.deepEqual(reply.sources, [{ url: 'https://example.org/paper', title: 'Публикация' }])
  await health.coach.chat('owner', { date, message: 'Не ищи исследования про белок' }, signal())
  assert.equal(research.mock.callCount(), 1)
})

test('coach rejects text pretending to call a function, invalid arguments and unadvertised or parallel calls', async t => {
  const valid = step('read_day', { date })
  const responses = [
    { content: JSON.stringify({ step: { tool: 'read_day', args: { date } } }) },
    step('find_products', { query: 'творог', profileId: 'other' }),
    step('research', { topic: 'protein' }),
    step('inspect_photo', { date, mode: 'dish', kind: 'lunch' }),
    { content: null, tool_calls: [...valid.tool_calls, ...plan.tool_calls] },
  ]
  const { health, calls } = fixture(responses, responses.length)
  t.after(() => health.close())
  for (const _response of responses) {
    await assert.rejects(health.coach.chat('owner', { date, message: 'Что у меня в дневнике?' }, signal()), /функци/)
  }
  assert.equal(calls(), responses.length)
  assert.equal(health.store.aiUsage(), responses.length)
  assert.deepEqual(health.store.list('owner', 'workouts'), [])
})
