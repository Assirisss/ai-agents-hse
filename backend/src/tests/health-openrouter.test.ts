import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import type { CoachReply } from '../../../shared/health-agent.js'
import type { HealthCapabilities } from '../../../shared/health.js'
import type { OrchestratorReply } from '../../../shared/orchestrator.js'
import { createApp } from '../app.js'
import { healthAiConfiguration } from '../health/config.js'
import { HealthService } from '../health/service.js'
import { HealthStore } from '../health/store.js'

const date = '2026-12-11'
const model = 'openrouter-test/vision-tools'
const endpoint = 'https://openrouter.ai/api/v1/chat/completions'
const env = {
  HEALTH_AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'mock-key',
  HEALTH_RUNPOD_ENDPOINT_ID: 'not-used', HEALTH_RUNPOD_API_KEY: 'not-used',
  HEALTH_OPENROUTER_MODEL: model,
}
const answer = (message: unknown, finish_reason = 'tool_calls') => Response.json({
  model, choices: [{ message, finish_reason }], usage: { prompt_tokens: 5, completion_tokens: 6 },
})
const call = (name: string, args: unknown) => answer({
  content: null, tool_calls: [{ id: 'call-' + name, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
})

function setup(t: TestContext, fetcher: typeof fetch, overrides: NodeJS.ProcessEnv = {}) {
  const configuration = healthAiConfiguration({ ...env, ...overrides }, fetcher)
  const health = new HealthService(new HealthStore(), configuration.assistant, configuration.monthlyLimit, configuration.planner)
  const app = createApp(undefined, { health, now: () => new Date(date + 'T12:00:00Z') })
  t.after(() => app.close())
  return { app, health }
}

test('only an explicit valid sports provider selects OpenRouter', () => {
  const fetcher: typeof fetch = async () => { throw new Error('Configuration must not use a network') }
  const absent = healthAiConfiguration({ OPENROUTER_API_KEY: 'mock-key' }, fetcher)
  assert.equal(absent.assistant.provider, null)
  assert.equal(absent.planner, undefined)
  const runpod = healthAiConfiguration({ ...env, HEALTH_AI_PROVIDER: undefined }, fetcher)
  assert.equal(runpod.assistant.provider, 'runpod')
  assert.equal(runpod.planner?.provider, 'runpod')
  for (const overrides of [{ OPENROUTER_API_KEY: '' }, { HEALTH_AI_PROVIDER: 'invalid-private-value' }]) {
    const invalid = healthAiConfiguration({ ...env, ...overrides }, fetcher)
    assert.equal(invalid.assistant.provider, null)
    assert.equal(invalid.planner, undefined)
    assert.equal(invalid.assistant.unavailable?.code, 'invalid-configuration')
    assert.doesNotMatch(invalid.warning ?? '', /invalid-private-value|mock-key/)
  }
  const openrouter = healthAiConfiguration({ ...env, HEALTH_RUNPOD_ENDPOINT_ID: 'https://ignored.example', HEALTH_OPENROUTER_MODEL: '',
    OPENROUTER_MODEL: 'openrouter/free' }, fetcher)
  assert.equal(openrouter.warning, null)
  assert.equal(openrouter.planner?.provider, 'openrouter')
  assert.equal(openrouter.assistant.model, 'google/gemini-2.5-flash-lite')
})

test('Graphite uses OpenRouter for the coach tools and hands off a profile-scoped workout draft', async t => {
  let sent = 0
  const { app, health } = setup(t, async (url, init) => {
    assert.equal(url, endpoint)
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer mock-key')
    const input = JSON.parse(String(init?.body))
    assert.equal(input.model, model)
    assert.equal(input.parallel_tool_calls, undefined)
    assert.equal(input.tool_choice, 'required')
    assert.deepEqual(input.provider, { require_parameters: true, allow_fallbacks: false })
    assert.equal(input.response_format, undefined)
    if (++sent === 1) return call('find_exercises', { query: 'Ходьба' })
    const [assistant, tool] = input.messages.slice(-2)
    assert.equal(assistant.tool_calls[0].id, tool.tool_call_id)
    assert.match(tool.content, /walking/)
    return call('prepare_workout', { mode: 'suggest', date, targetMinutes: 20,
      workout: { name: 'Ходьба', location: 'home', entries: [{ exerciseId: 'walking', name: 'Ходьба',
        kind: 'cardio', bodyweight: false, sets: [], minutes: 20, distanceKm: null }] },
    })
  })
  const capabilities = (await app.inject('/api/sport/capabilities')).json<HealthCapabilities>()
  assert.equal(capabilities.provider, 'openrouter')
  assert.equal(capabilities.model, model)
  assert.equal(capabilities.aiUnavailable, null)
  const response = await app.inject({ method: 'POST', url: '/api/orchestrator/ask?profileId=owner',
    payload: { message: 'Предложи тренировку дома на 20 минут', mode: 'rules' } })
  assert.equal(response.statusCode, 200)
  const reply = response.json<OrchestratorReply>()
  assert.deepEqual(reply.steps.map(step => [step.domain, step.status]), [['health', 'ok']])
  assert.equal(reply.trace.usage.modelCalls, 2)
  assert.equal(health.store.aiUsage(), sent)
  const path = '/api/sport/agent/drafts/' + reply.drafts[0].id
  const draft = (await app.inject(path + '?profileId=owner')).json()
  assert.equal(draft.workout.entries[0].exerciseId, 'walking')
  assert.equal((await app.inject(path + '?profileId=other')).statusCode, 404)
  assert.deepEqual(health.store.list('owner', 'workouts'), [])
  const confirmed = await app.inject({ method: 'POST', url: path + '/confirm?profileId=owner', payload: {
    date, name: draft.workout.name, location: draft.workout.location, entries: [{ ...draft.workout.entries[0], id: 'walking-entry' }],
  } })
  assert.equal(confirmed.statusCode, 200, confirmed.body)
  assert.equal(health.store.list('owner', 'workouts').length, 1)
  assert.equal(sent, 2)
})

test('OpenRouter coach photo submits an image only to structured completion and creates a review draft', async t => {
  let sent = 0
  const { app, health } = setup(t, async (url, init) => {
    assert.equal(url, endpoint)
    const input = JSON.parse(String(init?.body))
    if (++sent === 1) {
      assert.doesNotMatch(JSON.stringify(input.messages), /data:image/)
      return call('inspect_photo', { date, mode: 'dish', kind: 'lunch' })
    }
    assert.equal(input.tools, undefined)
    assert.equal(input.response_format.json_schema.name, 'health_draft')
    assert.equal(input.response_format.json_schema.strict, true)
    assert.equal(input.response_format.json_schema.schema.properties.food.type, 'object')
    assert.match(input.messages[1].content[1].image_url.url, /^data:image\/webp;base64,/)
    return answer({ content: JSON.stringify({ food: { name: 'Обед', components: [{ name: 'Рис', estimatedGrams: null, productId: null }],
      label: null }, message: '', warnings: [], questions: [] }) }, 'stop')
  }, { HEALTH_AI_MONTHLY_REQUEST_LIMIT: '2' })
  const photo = 'data:image/png;base64,' + (await sharp({ create: { width: 4, height: 4, channels: 3, background: '#eee' } }).png().toBuffer()).toString('base64')
  const payload = { date, message: 'Что на фото?', photo }
  const result = await app.inject({ method: 'POST', url: '/api/sport/agent/chat?profileId=owner', payload })
  assert.equal(result.statusCode, 200, result.body)
  const reply = result.json<CoachReply>()
  assert.equal(reply.draft?.kind, 'meals')
  assert.equal(reply.usage.modelCalls, 2)
  assert.equal(health.store.aiUsage(), 2)
  assert.doesNotMatch(JSON.stringify(health.store.draft('owner', reply.draft!.id)), /base64/)
  assert.deepEqual(health.store.list('owner', 'meals'), [])
  const limited = await app.inject({ method: 'POST', url: '/api/sport/agent/chat?profileId=owner', payload })
  assert.equal(limited.statusCode, 429)
  assert.equal(sent, 2)
})

test('OpenRouter routing errors are safe and a failed tool request uses exactly one quota slot', async t => {
  let sent = 0
  const { app, health } = setup(t, async url => {
    assert.equal(url, endpoint)
    sent++
    return new Response('Filter by Parameters / private provider details', { status: 404 })
  })
  const response = await app.inject({ method: 'POST', url: '/api/sport/agent/chat?profileId=owner',
    payload: { date, message: 'Предложи тренировку' } })
  assert.equal(response.statusCode, 503)
  assert.match(response.body, /OpenRouter.*проверьте|OpenRouter.*Проверьте/)
  assert.doesNotMatch(response.body, /private provider details|not-used|mock-key/)
  assert.equal(sent, 1)
  assert.equal(health.store.aiUsage(), 1)
})
