import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import sharp from 'sharp'
import { createApp } from '../app.js'
import { selectAgentPlanner } from '../llm/planners.js'
import { healthAiConfiguration } from '../health/config.js'
import { selectOrchestratorPlanner } from '../orchestrator/provider.js'
import { DraftExtractor } from '../planning/extract.js'
import { modelFromEnvironment } from '../planning/model.js'
import { researchWebFromEnvironment } from '../research/connectors/openrouter-search.js'
import { TrendResearchService } from '../trends/service.js'
import { wardrobeVisionFromEnvironment } from '../wardrobe/vision.js'

const env = {
  LLM_PROVIDER: 'polza', POLZA_API_KEY: 'mock-polza-key', POLZA_MODEL: 'openai/gpt-4o-mini',
  OPENROUTER_API_KEY: 'mock-openrouter-key', OPENROUTER_MODEL: 'openrouter/free',
  TREND_OPENROUTER_MODEL: 'openrouter/trend', WARDROBE_OPENROUTER_MODEL: 'openrouter/wardrobe',
  ORCHESTRATOR_OPENROUTER_MODEL: 'openrouter/orchestrator', WARDROBE_VISION_MODEL: 'openrouter/vision:free',
  RUNPOD_LLM_ENDPOINT_ID: 'legacy-runpod', TREND_LLM_MODEL: 'legacy-ollama', RESEARCH_WEB_SEARCH: 'on',
}
const signal = new AbortController().signal
const messages = [{ role: 'user' as const, content: 'Тестовый запрос' }]
const finish = { name: 'finish_chat', description: 'Обработать запрос', parameters: { type: 'object' } }
const usage = { prompt_tokens: 13, completion_tokens: 5, cost: 0.05, cost_rub: 0.05 }

function inspectRequest(url: Parameters<typeof fetch>[0], init?: RequestInit, model = env.POLZA_MODEL) {
  assert.equal(url.toString(), 'https://polza.ai/api/v1/chat/completions')
  const headers = new Headers(init?.headers)
  assert.equal(headers.get('Authorization'), 'Bearer mock-polza-key')
  assert.equal(headers.has('X-OpenRouter-Title'), false)
  assert.equal(init?.redirect, 'error')
  const body = JSON.parse(String(init?.body))
  assert.equal(body.model, model)
  for (const unused of ['provider', 'models', 'reasoning', 'plugins']) assert.equal(unused in body, false)
  return body
}

test('Polza defaults to Gemini for shared text and Mistral for image-capable flows', async () => {
  const defaults = { POLZA_API_KEY: env.POLZA_API_KEY, HEALTH_AI_PROVIDER: 'polza' }
  const text = 'google/gemini-3.5-flash-lite', visionModel = 'mistralai/mistral-small-3.2-24b-instruct'
  const planner = selectAgentPlanner(defaults, 'trends', undefined, async (url, init) => {
    inspectRequest(url, init, text)
    return Response.json({ model: text, choices: [{ message: { content: 'Готово' } }] })
  })!
  assert.equal((await planner.next(messages, [], signal)).model, text)
  assert.equal(modelFromEnvironment(defaults)?.model, text)
  assert.equal(healthAiConfiguration(defaults).assistant.model, visionModel)
  const vision = wardrobeVisionFromEnvironment(defaults, async (url, init) => {
    inspectRequest(url, init, visionModel)
    const content = JSON.stringify({ status: 'not_clothing', draft: null, description: 'Одежды на фото нет.', uncertainties: [] })
    return Response.json({ model: visionModel, choices: [{ message: { content } }] })
  })
  const image = await sharp({ create: { width: 40, height: 40, background: '#fff', channels: 3 } }).png().toBuffer()
  assert.equal((await vision.inspect({ id: randomUUID(), image: 'data:image/png;base64,' + image.toString('base64') }, signal)).model, visionModel)
})

test('Polza is used by the shared trend, research, wardrobe and Graphite planners', async t => {
  const fetcher: typeof fetch = async (url, init) => {
    const body = inspectRequest(url, init)
    const graph = body.tools.some((tool: { function: { name: string } }) => tool.function.name === 'finish')
    const call = { id: 'polza-call', function: { name: graph ? 'finish' : finish.name, arguments: '{"answer":"Готово"}' } }
    if (!graph) assert.deepEqual(body.tool_choice, { type: 'function', function: { name: finish.name } })
    return Response.json({ model: env.POLZA_MODEL, usage, choices: [{ message: { content: null, tool_calls: [call] } }] })
  }
  const planner = selectAgentPlanner(env, 'trends', undefined, fetcher)!
  const wardrobePlanner = selectAgentPlanner(env, 'wardrobe', planner, fetcher)!
  const orchestratorPlanner = selectOrchestratorPlanner(env, planner, fetcher)!
  const trends = new TrendResearchService(undefined, undefined, undefined, { planner })
  const app = createApp(trends, { wardrobePlanner, orchestratorPlanner, vision: wardrobeVisionFromEnvironment(env) })
  t.after(() => app.close())

  assert.equal((await app.inject('/api/trends/capabilities')).json().ai.provider, 'polza')
  assert.equal((await app.inject('/api/research/capabilities')).json().planner, 'polza')
  const wardrobe = (await app.inject('/api/wardrobe/agent/capabilities')).json()
  assert.equal(wardrobe.provider, 'polza')
  assert.equal(wardrobe.vision.provider, 'polza')
  const turn = await planner.forRun!().next(messages, [finish], signal)
  assert.equal(turn.calls[0].id, 'polza-call')
  assert.deepEqual(turn.usage, { promptTokens: 13, completionTokens: 5, costUsd: null })
  const reply = await app.orchestrator.ask('demo', { message: 'Как это устроено?' })
  assert.equal(reply.trace.coordinatorProvider, 'polza')
  assert.equal(reply.trace.coordinatorModel, env.POLZA_MODEL)
  assert.equal(reply.trace.coordinator.costUsd, null)
  assert.equal(reply.answer, 'Готово')
})

test('Graphite uses plain Polza replies for greetings, capabilities and discussion of the previous result', async t => {
  const replies = ['Привет! Чем могу помочь?', 'Могу искать в интернете и разбирать источники.', 'Мы выбрали оливковую куртку как зелёный акцент.']
  let sent = 0
  const planner = selectOrchestratorPlanner(env, undefined, async (url, init) => {
    const body = inspectRequest(url, init)
    assert.equal(body.tools, undefined)
    assert.equal(body.tool_choice, undefined)
    if (sent === 1) assert.match(body.messages[0].content, /искать информацию в интернете/)
    if (sent === 2) assert.equal(body.messages[1].content, 'В комплекте оливковая куртка.')
    else assert.equal(body.messages.length, 2)
    return Response.json({ model: env.POLZA_MODEL, usage, choices: [{ message: { content: replies[sent++] } }] })
  })!
  const app = createApp(undefined, { orchestratorPlanner: planner })
  t.after(() => app.close())
  const history = [{ role: 'assistant' as const, content: 'В комплекте оливковая куртка.' }]
  const prompts = ['Привет!', 'Привет, что ты умеешь?', 'А подробнее?']
  for (const [index, message] of prompts.entries()) {
    const response = await app.inject({ method: 'POST', url: '/api/orchestrator/ask/stream',
      payload: { message, history, mode: 'auto', section: 'wardrobe' } })
    assert.equal(response.statusCode, 200, response.body)
    const events = response.body.trim().split('\n').map(line => JSON.parse(line))
    assert.equal(events.length, 1)
    const [{ reply, type }] = events
    assert.equal(type, 'result')
    assert.equal(reply.trace.coordinatorModel, env.POLZA_MODEL)
    assert.equal(reply.route, 'agent')
    assert.equal(reply.answer, replies[index])
    assert.deepEqual(reply.steps, [])
    assert.deepEqual(reply.drafts, [])
  }
  const rules = await app.orchestrator.ask('default', { message: 'Что ты умеешь?', mode: 'rules' })
  assert.match(rules.answer, /в интернете/)
  assert.equal(rules.trace.usage.modelCalls, 0)
  assert.equal(sent, 3)
})

test('explicit provider selection keeps keys separate and Polza never repeats a failed submission', async t => {
  let attempts = 0
  const planner = selectAgentPlanner(env, 'trends', undefined, async (url, init) => {
    inspectRequest(url, init)
    attempts++
    return new Response('Filter by Parameters mock-polza-key', { status: 404 })
  })!
  await assert.rejects(() => planner.next(messages, [finish], signal), /^Error: Polza AI ответил HTTP 404$/)
  assert.equal(attempts, 1)
  assert.throws(() => selectAgentPlanner({ ...env, POLZA_API_KEY: '' }, 'trends'), /POLZA_API_KEY/)
  assert.throws(() => selectAgentPlanner({ ...env, LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: '' }, 'trends'), /OPENROUTER_API_KEY/)

  const legacy = selectAgentPlanner({ ...env, LLM_PROVIDER: 'openrouter' }, 'trends', undefined, async (url, init) => {
    assert.equal(url.toString(), 'https://openrouter.ai/api/v1/chat/completions')
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer mock-openrouter-key')
    assert.equal(JSON.parse(String(init?.body)).model, 'openrouter/trend')
    return Response.json({ usage: { ...usage, cost: 0.001 }, choices: [{ message: { content: 'Готово' } }] })
  })!
  assert.equal((await legacy.next(messages, [finish], signal)).usage?.costUsd, 0.001)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  assert.equal(researchWebFromEnvironment(env, db).provider, 'google-news-rss')
})

test('Polza calendar model segments free text with a strict JSON schema and supports agent tool calls', async () => {
  const model = modelFromEnvironment(env, async (url, init) => {
    const body = inspectRequest(url, init)
    if (body.tools) {
      assert.equal(body.tool_choice, 'auto')
      return Response.json({ choices: [{ message: { tool_calls: [{ id: 'calendar-call', function: { name: finish.name, arguments: '{}' } }] } }] })
    }
    const format = body.response_format
    assert.equal(format.type, 'json_schema')
    assert.equal(format.json_schema.strict, true)
    const schema = format.json_schema.schema
    const itemSchema = schema.properties.items.items
    for (const object of [schema, itemSchema]) {
      assert.equal(object.additionalProperties, false)
      assert.deepEqual(object.required, Object.keys(object.properties))
    }
    assert.equal('default' in itemSchema.properties.when, false)
    const result = { items: [{ kind: 'task', title: 'Купить молоко', when: 'завтра', deadline: '', duration: '', repeat: '' }], question: '' }
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] })
  })!
  const extract = new DraftExtractor(model)
  assert.equal(extract.modelInfo?.provider, 'polza')
  const draft = await extract.extract('Купить молоко завтра', { now: new Date('2026-12-11T12:00:00Z'), timeZone: 'Europe/Moscow' }, { force: true, signal })
  assert.equal(draft.method, 'ai')
  assert.equal(draft.items[0].title, 'Купить молоко')
  assert.equal((await model.chat(messages, [finish], signal)).calls[0].id, 'calendar-call')
})

test('Polza wardrobe vision posts one normalized image and uses the dedicated model override', async t => {
  let attempts = 0
  const model = 'openai/gpt-4o'
  const vision = wardrobeVisionFromEnvironment({ ...env, WARDROBE_POLZA_VISION_MODEL: model }, async (url, init) => {
    const body = inspectRequest(url, init, model)
    attempts++
    assert.equal(body.response_format.type, 'json_schema')
    const part = body.messages[1].content[1]
    assert.equal(part.type, 'image_url')
    assert.match(part.image_url.url, /^data:image\/jpeg;base64,/)
    const draft = { name: 'Футболка', category: 'tops', color: 'white', season: 'all', brand: '', notes: '' }
    const content = JSON.stringify({ status: 'recognized', draft, description: 'Белая футболка', uncertainties: [] })
    return Response.json({ model, choices: [{ finish_reason: 'stop', message: { content } }] })
  })
  const app = createApp(undefined, { vision })
  t.after(() => app.close())
  const image = await sharp({ create: { width: 40, height: 40, background: '#fff', channels: 3 } }).png().toBuffer()
  const result = await app.inject({
    method: 'POST', url: '/api/wardrobe/agent/photos/inspect',
    payload: { id: randomUUID(), image: `data:image/png;base64,${image.toString('base64')}`, message: 'Что на фото?' },
  })
  assert.equal(result.statusCode, 200, result.body)
  assert.equal(result.json().draft.name, 'Футболка')
  assert.equal(result.json().provider, 'polza')
  assert.equal(attempts, 1)
})
