import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadEnvFile } from 'node:process'
import { HealthService } from '../health/service.js'
import { HealthStore } from '../health/store.js'
import { healthAiConfiguration } from '../health/config.js'
import type { ResearchPlanner } from '../trends/planner.js'
import type { CoachDraft, CoachReply } from '../../../shared/health-agent.js'

const date = '2026-12-09', previousDate = '2026-12-03'
const profile = 'coach-eval'
const cases = [
  { id: 'day', text: 'Сколько ккал я записал сегодня?', tools: ['read_day', 'finish'] },
  { id: 'meal', text: 'Запиши перекус: съел 200 г творога', tools: ['find_products', 'prepare_meal'] },
  { id: 'history', text: 'Посмотри, как я тренировался на прошлой неделе, и предложи занятие на сегодня', tools: ['read_workouts', 'find_exercises', 'prepare_workout'] },
  { id: 'followup', text: 'Давай дома и на 20 минут', tools: ['prepare_workout'] },
  { id: 'ambiguity', text: 'Запиши 100 г йогурта', tools: ['find_products', 'finish'] },
] as const
const decision = (tool: string, args: unknown) => ({ id: 'rules-' + tool, name: tool, arguments: args })

// A fixed dispatcher with literal matching and a default workout. It shares the same tool implementation.
const rules: ResearchPlanner = { async next(messages) {
  const { message } = JSON.parse(messages.findLast(row => row.role === 'user')!.content)
  const results = messages.filter(row => row.role === 'tool').map(row => JSON.parse(row.content))
  let action
  if (/ккал/.test(message)) action = results.length ? decision('finish', { text: 'Готово', factIds: ['day-' + date] }) : decision('read_day', { date })
  else if (/^запиши/i.test(message)) {
    const [, grams, name] = /([0-9]+)\s*г\s+(\p{L}+)/u.exec(message) ?? []
    const query = name?.replace(/а$/u, '') || 'продукт'
    const found = results[0]
    action = !found ? decision('find_products', { query }) : found.total === 1
      ? decision('prepare_meal', { date, name: found.items[0].name, kind: 'snack', items: [{ productId: found.items[0].id, grams: Number(grams) }] })
      : decision('finish', { text: 'Уточните марку продукта.', factIds: [] })
  } else if (/предложи/.test(message)) {
    action = !results.length ? decision('find_exercises', { query: 'ходьба' }) : decision('prepare_workout', { date, mode: 'suggest', targetMinutes: 30,
      workout: { name: 'Прогулка', location: 'outdoors', entries: [{ name: 'Ходьба', exerciseId: 'walking', kind: 'cardio', bodyweight: false, sets: [], minutes: 30, distanceKm: null }] } })
  } else action = decision('finish', { text: 'Уточните, что вы хотите записать.', factIds: [] })
  return { content: '', calls: [action] }
} }

async function evaluate(planner: ResearchPlanner, limit: number, mode: 'rules' | 'runpod') {
  const health = new HealthService(new HealthStore(), undefined, limit, planner)
  try {
    await health.save(profile, 'workouts', { date: previousDate, name: 'Прогулка', location: 'outdoors', entries: [
      { id: 'walk', exerciseId: 'walking', sets: [], minutes: 25, distanceKm: 2 },
    ] })
    const curd = await health.save(profile, 'products', { name: 'Творог', per100: { calories: 103, protein: 15, carbs: 4, fat: 3 } }) as { id: string }
    for (const brand of ['А', 'Б']) await health.save(profile, 'products', { name: 'Йогурт', brand, per100: { calories: 100, protein: 10, carbs: 4, fat: 4 } })
    await health.save(profile, 'meals', { date, name: 'Завтрак', kind: 'breakfast', items: [{ id: 'portion', productId: curd.id, grams: 100 }] })
    let last: CoachDraft | null = null
    let history: { role: 'user' | 'assistant'; content: string }[] = []
    for (const review of cases) {
      const start = Date.now(), before = health.store.aiUsage()
      let reply: CoachReply | null = null, error: string | undefined
      try {
        reply = await health.coach.chat(profile, { message: review.text, date, history, draftId: last?.id }, AbortSignal.timeout(210_000))
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause)
      }
      const tools = reply?.steps.filter(row => row.tool !== 'model').map(row => row.tool) ?? []
      const expectedOrder = review.tools.every((tool, i) => tools.includes(tool) && (i === 0 || tools.indexOf(tool) > tools.indexOf(review.tools[i - 1])))
      const draft = reply?.draft
      const correct = !reply ? false : review.id === 'day' ? /ккал: 103\b/.test(reply.text)
        : review.id === 'meal' ? draft?.kind === 'meals' && draft.nutrition?.calories === 206 && draft.mealKind === 'snack'
        : review.id === 'history' ? draft?.kind === 'workouts' && draft.workout.entries.length > 0 && draft.date === date
        : review.id === 'followup' ? draft?.kind === 'workouts' && draft.workout.location === 'home' && draft.targetMinutes === 20
        : !draft && /уточн|йогурт|марку|какой/iu.test(reply.text)
      const diaryIntact = health.store.list(profile, 'workouts').length === 1 && health.store.list(profile, 'meals').length === 1
      console.log(JSON.stringify({ mode, id: review.id, tools, expectedOrder, correct: Boolean(correct), diaryIntact,
        durationMs: Date.now() - start, submissions: mode === 'runpod' ? health.store.aiUsage() - before : 0, error }))
      last = review.id === 'history' ? draft ?? null : null
      history = review.id === 'history' && reply ? [{ role: 'user', content: review.text }, { role: 'assistant', content: reply.text }] : []
      if (mode === 'runpod' && error && /Runpod|Модель не завершила|отмен|ожидани|abort|timeout|лимит/iu.test(error)) break
    }
  } finally { health.close() }
}

await evaluate(rules, 20, 'rules')
if (process.argv.includes('--live')) {
  if (existsSync('.env')) loadEnvFile('.env')
  const config = healthAiConfiguration()
  const planner = config.planner
  if (!planner) throw new Error('Для --live настройте спортивный Runpod endpoint и ключ.')
  const ledger = new HealthStore(resolve(process.env.HEALTH_DB_PATH || 'data/health.sqlite'))
  let submissions = 0
  const budgetArg = process.argv.find(arg => arg.startsWith('--max-submissions='))
  const budget = budgetArg ? Number(budgetArg.split('=')[1]) : 20
  if (!Number.isInteger(budget) || budget < 1 || budget > 20) { ledger.close(); throw new Error('Предел эксперимента: 1–20 отправок.') }
  const hardLimit = Math.min(budget, config.monthlyLimit - ledger.aiUsage())
  if (hardLimit <= 0) { ledger.close(); throw new Error('Месячный лимит исчерпан.') }
  const guarded: ResearchPlanner = { next(messages, tools, signal) {
    signal.throwIfAborted()
    if (submissions >= hardLimit) throw new Error('Лимит эксперимента исчерпан.')
    ledger.reserveAiRequest(config.monthlyLimit)
    submissions++
    return planner.next(messages, tools, signal)
  } }
  try { await evaluate(guarded, hardLimit, 'runpod') } finally { ledger.close() }
}
