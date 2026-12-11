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
const polzaEndpoint = 'https://polza.ai/api/v1/chat/completions'
const polzaEnv = { HEALTH_AI_PROVIDER: 'polza', POLZA_API_KEY: 'mock-polza-key', POLZA_MODEL: 'openai/gpt-4o-mini' }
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
  const polza = healthAiConfiguration({ ...env, ...polzaEnv, HEALTH_POLZA_MODEL: 'openai/gpt-4.1-mini' }, fetcher)
  assert.equal(polza.assistant.provider, 'polza')
  assert.equal(polza.planner?.provider, 'polza')
  assert.equal(polza.assistant.model, 'openai/gpt-4.1-mini')
  const noPolzaKey = healthAiConfiguration({ ...env, ...polzaEnv, POLZA_API_KEY: '' }, fetcher)
  assert.equal(noPolzaKey.planner, undefined)
  assert.match(noPolzaKey.assistant.unavailable?.message ?? '', /Polza AI/)
  assert.match(noPolzaKey.warning ?? '', /POLZA_API_KEY/)
  assert.doesNotMatch(noPolzaKey.warning ?? '', /mock-key/)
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
    sent++
    assert.deepEqual(input.tools.map((item: { function: { name: string } }) => item.function.name), ['prepare_workout', 'finish'])
    assert.match(input.messages.at(-1).content, /"exerciseCatalog".*"id":"walking"/)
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
  assert.equal(reply.trace.usage.modelCalls, 1)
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
  assert.equal(sent, 1)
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

test('Polza AI uses only its own key for the coach and structured photo and keeps both drafts pending', async t => {
  let sent = 0
  const { app, health } = setup(t, async (url, init) => {
    assert.equal(url, polzaEndpoint)
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer mock-polza-key')
    assert.equal(init?.redirect, 'error')
    const input = JSON.parse(String(init?.body))
    assert.equal(input.model, polzaEnv.POLZA_MODEL)
    assert.equal(input.provider, undefined)
    switch (++sent) {
      case 1: {
        const schema = input.tools.find((item: { function: { name: string } }) => item.function.name === 'prepare_workout').function.parameters
        assert.equal(schema.properties.workout.properties.entries.type, 'array')
        assert.ok(schema.required.includes('workout'))
        assert.doesNotMatch(JSON.stringify(schema), /"(?:\$schema|maxItems|minimum|pattern|maximum)":/)
        return call('prepare_workout', { mode: 'record', date, targetMinutes: null,
          workout: { name: 'Ходьба', location: 'home', entries: [{ exerciseId: 'walking', name: 'Ходьба',
            kind: 'cardio', bodyweight: false, sets: [], minutes: 20, distanceKm: null }] },
        })
      }
      case 2:
        assert.doesNotMatch(JSON.stringify(input.messages), /data:image/)
        return call('inspect_photo', { date, mode: 'dish', kind: 'lunch' })
      case 3:
        assert.equal(input.tools, undefined)
        assert.match(input.messages[1].content[1].image_url.url, /^data:image\/webp;base64,/)
        assert.doesNotMatch(JSON.stringify(input.response_format.json_schema.schema), /"(?:\$schema|maxItems|maximum)":/)
        return answer({ content: JSON.stringify({ food: { name: 'Обед', components: [{ name: 'Рис', estimatedGrams: null, productId: null }],
          label: null }, message: '', warnings: [], questions: [] }) }, 'stop')
      default:
        assert.fail('Unexpected Polza request')
    }
  }, polzaEnv)
  const capabilities = (await app.inject('/api/sport/capabilities')).json<HealthCapabilities>()
  assert.equal(capabilities.provider, 'polza')
  assert.equal(capabilities.model, polzaEnv.POLZA_MODEL)
  const workout = (await app.inject({ method: 'POST', url: '/api/orchestrator/ask?profileId=owner',
    payload: { message: 'Запиши ходьбу как тренировку', mode: 'rules' } })).json<OrchestratorReply>()
  assert.deepEqual(workout.steps.map(step => [step.domain, step.status]), [['health', 'ok']])
  assert.equal(health.store.draft('owner', workout.drafts[0].id)?.kind, 'workouts')
  const photo = 'data:image/png;base64,' + (await sharp({ create: { width: 4, height: 4, channels: 3, background: '#eee' } }).png().toBuffer()).toString('base64')
  const meal = (await app.inject({ method: 'POST', url: '/api/sport/agent/chat?profileId=owner',
    payload: { date, message: 'Что на фото?', photo } })).json<CoachReply>()
  assert.equal(meal.draft?.kind, 'meals')
  assert.equal(health.store.aiUsage(), 3)
  assert.equal(sent, 3)
  assert.deepEqual(health.store.list('owner', 'workouts'), [])
  assert.deepEqual(health.store.list('owner', 'meals'), [])
})

test('the compact tool schema keeps strict server validation of Polza AI drafts', async t => {
  const { app, health } = setup(t, async () => call('prepare_workout', { mode: 'record', date, targetMinutes: 181,
    workout: { name: 'Ходьба', location: 'home', entries: [{ exerciseId: 'walking', name: 'Ходьба',
      kind: 'cardio', bodyweight: false, sets: [], minutes: 20, distanceKm: null }] },
  }), polzaEnv)
  const response = await app.inject({ method: 'POST', url: '/api/sport/agent/chat?profileId=owner',
    payload: { date, message: 'Запиши тренировку' } })
  assert.equal(response.statusCode, 502)
  assert.match(response.body, /Аргументы функции тренера не прошли проверку/)
  assert.equal(health.store.aiUsage(), 1)
  assert.deepEqual(health.store.list('owner', 'workouts'), [])
})

test('a standalone Polza workout spends its calls on proposals and still rejects invented exercise IDs', async t => {
  let sent = 0
  const { app, health } = setup(t, async (url, init) => {
    assert.equal(url, polzaEndpoint)
    const input = JSON.parse(String(init?.body))
    assert.deepEqual(input.tools.map((item: { function: { name: string } }) => item.function.name), ['prepare_workout', 'finish'])
    if (++sent === 1) {
      const { exerciseCatalog } = JSON.parse(input.messages.at(-1).content)
      assert.ok(exerciseCatalog.some((item: { id: string }) => item.id === 'push-ups'))
    } else {
      assert.match(input.messages.at(-1).content, /только ID из переданного exerciseCatalog/)
    }
    return call('prepare_workout', { mode: 'record', date, targetMinutes: 20,
      workout: { name: 'Тренировка дома', location: 'home', entries: [{ exerciseId: sent === 1 ? 'invented' : 'push-ups',
        name: 'Отжимания', kind: 'strength', bodyweight: true, sets: [{ reps: 8, weight: 40 }], minutes: null, distanceKm: null }] },
    })
  }, polzaEnv)
  const response = await app.inject({ method: 'POST', url: '/api/sport/agent/chat?profileId=owner', payload: {
    date, message: 'Составь черновик домашней тренировки на 20 минут без инвентаря.',
  } })
  assert.equal(response.statusCode, 200, response.body)
  const reply = response.json<CoachReply>()
  assert.deepEqual(reply.steps.map(step => step.tool), ['model', 'prepare_workout', 'model', 'prepare_workout'])
  assert.equal(reply.usage.modelCalls, 2)
  assert.equal(health.store.aiUsage(), 2)
  assert.equal(reply.draft?.kind, 'workouts')
  assert.deepEqual(reply.draft.workout.entries.map(entry => [entry.exerciseId, entry.sets[0].weight]), [['push-ups', null]])
  assert.deepEqual(health.store.list('owner', 'workouts'), [])
})
