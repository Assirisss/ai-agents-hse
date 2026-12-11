import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { createApp } from '../app.js'
import { FinanceChatService } from '../finance/chat.js'
import { FinanceService } from '../finance/service.js'
import { MemoryFinanceStore } from '../finance/store.js'
import { HealthService } from '../health/service.js'
import { HealthStore } from '../health/store.js'
import { routeMessage } from '../orchestrator/router.js'
import { SecretBox } from '../planning/secrets.js'
import { PlanningService } from '../planning/service.js'
import { PlanningStore } from '../planning/store.js'
import type { ResearchPlanner } from '../trends/planner.js'
import type { OrchestratorAskRequest, OrchestratorReply } from '../../../shared/orchestrator.js'
import { conversationContext } from '../../../shared/orchestrator-display.mjs'

const clock = () => new Date('2026-12-09T23:05:00Z')
const owner = 'owner'

function setup(t: TestContext, health = new HealthService(new HealthStore()), orchestratorPlanner?: ResearchPlanner) {
  const planning = new PlanningService(new PlanningStore(':memory:', SecretBox.ephemeral(), clock), undefined, { clock })
  const finance = new FinanceService(new MemoryFinanceStore(), undefined, undefined, { now: clock })
  const financeChat = new FinanceChatService(finance, undefined, clock)
  const app = createApp(undefined, { now: clock, health, planning, finance, financeChat, orchestratorPlanner })
  t.after(() => app.close())
  const conversationId = randomUUID()
  async function ask(payload: OrchestratorAskRequest, profile = owner) {
    const response = await app.inject({ method: 'POST', url: '/api/orchestrator/ask?profileId=' + profile,
      payload: { mode: 'rules', conversationId, ...payload } })
    assert.equal(response.statusCode, 200, response.body)
    return response.json<OrchestratorReply>()
  }
  return { app, ask, health, planning, finance }
}

test('the common API keeps the last calendar read ahead of the screen hint and switches on explicit finance requests', async t => {
  const { ask, planning } = setup(t)
  planning.createEvent(owner, { title: 'Плановая встреча', start: '2026-12-11T13:00:00Z', end: '2026-12-11T13:30:00Z' })
  planning.createEvent('other', { title: 'Встреча другого профиля', start: '2026-12-11T13:30:00Z', end: '2026-12-11T14:00:00Z' })
  const question = 'Покажи расписание на сегодня'
  const first = await ask({ message: question, section: 'finance' })
  assert.deepEqual(first.steps.map(({ domain, status }) => [domain, status]), [['planning', 'ok']])
  const context = conversationContext([{ question, reply: first }])
  const tomorrow = await ask({ message: 'А завтра?', section: 'finance', ...context })
  assert.deepEqual(tomorrow.steps.map(({ domain, status }) => [domain, status]), [['planning', 'ok']])
  assert.match(tomorrow.answer, /Плановая встреча/)
  assert.doesNotMatch(tomorrow.answer, /другого профиля/)
  assert.deepEqual(tomorrow.drafts, [])
  assert.equal(planning.store.events(owner).length, 1)
  const switchDomain = await ask({ message: '/balance', section: 'planning', ...context })
  assert.deepEqual(switchDomain.steps.map(step => step.domain), ['finance'])
  const hinted = await ask({ message: 'Сколько осталось?', section: 'finance' })
  assert.match(hinted.answer, /Наличные/)
  assert.deepEqual((await ask({ message: 'Нарисуй радугу', section: 'finance' })).steps, [])
})

test('a short financial follow-up retains the breakdown and filters and reads only posted rows in its profile', async t => {
  const { ask, finance } = setup(t)
  const post = async (date: string, categoryId: string, amount: number, profile = owner) => {
    const draft = await finance.createDraft(profile, { date, categoryId, amount, kind: 'expense', accountId: 'cash', description: 'Тестовая покупка' })
    return finance.confirmDraft(profile, draft.id)
  }
  await post('2026-12-03', 'food', 32_000)
  const previous = await post('2026-11-08', 'food', 76_000)
  await post('2026-11-09', 'transport', 120_000)
  await post('2026-11-09', 'food', 540_000, 'other')
  const question = 'Покажи разбивку расходов по категории Продукты за этот месяц'
  const first = await ask({ message: question })
  assert.match(first.answer, /320,00/)
  const second = await ask({ message: 'А за прошлый месяц?', section: 'planning', ...conversationContext([{ question, reply: first }]) })
  assert.deepEqual(second.steps.map(({ domain, status }) => [domain, status]), [['finance', 'ok']])
  assert.match(second.answer, /760,00/)
  assert.equal(second.financeEvidence?.[0].filter.categoryId, 'food')
  assert.deepEqual(second.financeEvidence?.[0].operationIds, [previous.id])
  assert.deepEqual(second.drafts, [])
})

test('the diary reads its own local dates and short continuations without contacting the sports model', async t => {
  const { ask, health } = setup(t)
  const coach = t.mock.method(health.coach, 'chat')
  health.settings(owner, { timeZone: 'Pacific/Honolulu', goals: { calories: null, protein: null, fat: null, carbs: null } })
  health.store.ensureProfile('other')
  const product = { id: 'product', name: 'Тестовый продукт', brand: '', per100: { calories: 105, protein: 10, carbs: 2, fat: 1 } }
  health.store.save(owner, 'products', product)
  health.store.save('other', 'products', { ...product, per100: { ...product.per100, calories: 999 } })
  for (const [date, grams, profile] of [['2026-12-09', 200, owner], ['2026-12-08', 300, owner], ['2026-12-08', 100, 'other']] as const) {
    await health.save(profile, 'meals', { date, name: 'Тестовый приём пищи', kind: 'snack', items: [{ id: date, productId: 'product', grams }] })
  }
  const question = 'Сколько калорий сегодня?'
  const first = await ask({ message: question })
  assert.match(first.answer, /2026-12-09.*ккал: 210/)
  const second = await ask({ message: 'А вчера?', section: 'finance', ...conversationContext([{ question, reply: first }]) })
  assert.match(second.answer, /2026-12-08.*ккал: 315/)
  assert.doesNotMatch(second.modelSafeAnswer, /315/)
  assert.deepEqual(second.steps.map(({ domain, status }) => [domain, status]), [['health', 'ok']])
  assert.equal(coach.mock.callCount(), 0)
  assert.equal(second.trace.usage.modelCalls, 0)
})

test('the sports model receives only current health history and cannot resume another profile’s draft', async t => {
  const requests: { message: string; previousDraft: { id: string } | null }[] = []
  const health = new HealthService(new HealthStore(), undefined, 100, {
    async next(messages) {
      assert.doesNotMatch(JSON.stringify(messages), /Тестовая финансовая тема/)
      requests.push(JSON.parse(messages.at(-1)!.content))
      return { content: '', calls: [{ id: 'workout', name: 'prepare_workout', arguments: { mode: 'record', date: '2026-12-10',
        targetMinutes: null, workout: { name: 'Ходьба', location: 'home', entries: [{ exerciseId: 'walking', name: 'Ходьба',
          kind: 'cardio', bodyweight: false, sets: [], minutes: 20, distanceKm: null }] } } }] }
    },
  })
  const { app, ask } = setup(t, health)
  const financeQuestion = 'Покажи расходы: Тестовая финансовая тема'
  const financialTurn = { question: financeQuestion, reply: await ask({ message: financeQuestion }) }
  const question = 'Запиши ходьбу как тренировку'
  const first = await ask({ message: question, ...conversationContext([financialTurn]) })
  const context = conversationContext([financialTurn, { question, reply: first }])
  const draftId = first.drafts[0].id
  assert.equal(requests[0].previousDraft, null)
  const followUp = await ask({ message: 'Давай дома и на 20 минут', ...context })
  assert.deepEqual(followUp.drafts.map(item => item.domain), ['health'])
  assert.equal(requests[1].previousDraft?.id, draftId)
  const stranger = await ask({ message: 'Давай дома и на 20 минут', ...context }, 'other')
  assert.deepEqual(stranger.steps, [])
  assert.equal((await app.inject('/api/sport/agent/drafts/' + draftId + '?profileId=other')).statusCode, 404)
  const differentTopic = conversationContext([{ question, reply: first }, financialTurn])
  const stale = await ask({ message: 'Давай дома и на 20 минут', ...differentTopic })
  assert.deepEqual(stale.steps, [])
  const yes = await ask({ message: 'Да', section: 'health', ...context })
  assert.deepEqual(yes.steps, [])
  assert.deepEqual(yes.drafts, [])
  assert.equal(requests.length, 2)
  assert.deepEqual(health.store.list(owner, 'workouts'), [])
})

test('the common API delegates independent local research using its own clause', async t => {
  const { app, ask, planning } = setup(t)
  planning.createTask(owner, { title: 'Сверить ведомость', due: '2026-12-10' })
  const document = await app.inject({ method: 'POST', url: '/api/research/knowledge/documents?profileId=' + owner, payload: {
    profileId: owner, filename: 'mayak.txt', title: 'Регламент телеметрии «Маяк»',
    content: 'В регламенте телеметрии «Маяк» сигнал готовности обозначается кодом ЛАЗУРЬ-47.',
  } })
  assert.equal(document.statusCode, 201)
  const reply = await ask({ message: 'Покажи открытые задачи и найди документ о сигнале готовности телеметрии «Маяк».' })
  assert.deepEqual(reply.steps.map(({ domain, status }) => [domain, status]), [['planning', 'ok'], ['research', 'ok']])
  assert.match(reply.answer, /Сверить ведомость/)
  assert.match(reply.answer, /ЛАЗУРЬ-47/)
  assert.doesNotMatch(reply.modelSafeAnswer, /ЛАЗУРЬ-47/)
  assert.deepEqual(reply.drafts, [])
  assert.equal(routeMessage('Покажи свободные окна и подбери одежду с учётом этих окон').requests, undefined)
})

test('auto answers an independent task list and explicit local document lookup once', async t => {
  const next = t.mock.fn(async () => ({ content: '', calls: [] }))
  const { app, ask, planning } = setup(t, undefined, { next })
  planning.createTask(owner, { title: 'Проверить слайды «Маяка»', due: '2026-12-10' })
  const document = await app.inject({ method: 'POST', url: '/api/research/knowledge/documents?profileId=' + owner, payload: {
    profileId: owner, filename: 'mayak.txt', title: 'Памятка проекта «Маяк»',
    content: 'Готовность демонстрации проекта «Маяк» проверяют по трём пунктам: открыть общую сводку, показать черновик встречи и открыть его после подтверждения через календарь. Сигнал готовности — ЛАЗУРЬ-47.',
  } })
  assert.equal(document.statusCode, 201)
  const message = 'Покажи список открытых задач и найди в моих документах, как проверяют готовность демонстрации проекта «Маяк».'
  const reply = await ask({ message, mode: 'auto' })
  assert.equal(reply.route, 'rules')
  assert.equal(next.mock.callCount(), 0)
  assert.equal(reply.trace.usage.modelCalls, 0)
  assert.deepEqual(reply.steps.map(({ domain, status }) => [domain, status]), [['planning', 'ok'], ['research', 'ok']])
  assert.match(reply.answer, /Проверить слайды «Маяка»/)
  assert.equal([...reply.answer.matchAll(/проверяют по трём пунктам/g)].length, 1)
  assert.doesNotMatch(reply.answer, /ответ не найден|Резервный маршрут/)
  assert.doesNotMatch(reply.modelSafeAnswer, /проверяют по трём пунктам/)
  assert.deepEqual(reply.drafts, [])
  assert.equal(routeMessage('Покажи открытые задачи и покажи баланс счетов').confident, false)
})
