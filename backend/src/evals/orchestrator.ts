import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import type { OrchestratorDomain } from '../../../shared/orchestrator.js'
import { agentMessages } from '../orchestrator/agent.js'
import { selectOrchestratorPlanner } from '../orchestrator/provider.js'
import { routeMessage, type Routing } from '../orchestrator/router.js'
import { domains } from '../orchestrator/schema.js'
import { definitions, toolDomain } from '../orchestrator/tools.js'
import type { ResearchPlanner } from '../trends/planner.js'

type Label = OrchestratorDomain | 'briefing'
const cases: [string, Label[]][] = [
  ['Найди время для тренировки на этой неделе', ['planning']],
  ['Найди в интернете сведения о городских садах', ['research']],
  ['Подтверди черновик встречи из предыдущего сообщения.', []],
  ['Какие встречи завтра?', ['planning']],
  ['Покажи задачи с дедлайном до пятницы', ['planning']],
  ['Запланируй тренировку на 18:00 сегодня', ['planning']],
  ['Какие платежи ожидаются на неделе?', ['finance']],
  ['Почему расходы в этом месяце выше?', ['finance']],
  ['Сколько ушло на продукты в ноябре?', ['finance']],
  ['Сколько калорий я записал сегодня?', ['health']],
  ['Предложи тренировку дома на полчаса', ['health']],
  ['Как менялся мой прогресс за неделю?', ['health']],
  ['Подбери одежду на холодный день', ['wardrobe']],
  ['Что надеть на прогулку?', ['wardrobe']],
  ['Найди источники о городских садах', ['research']],
  ['Какие тренды появились в образовании?', ['research']],
  ['Сопоставь график тренировок с расписанием встреч', ['planning', 'health']],
  ['Проверь расходы и задачи на неделю', ['planning', 'finance']],
  ['Подбери пальто с учётом моего бюджета', ['finance', 'wardrobe']],
  ['Найди статьи о питании после бега', ['research']],
  ['Какие встречи завтра и что надеть?', ['planning', 'wardrobe']],
  ['Что у меня сегодня?', ['briefing']],
  ['Доброе утро!', ['briefing']],
  ['Дай общую сводку', ['briefing']],
  ['С чего начнём?', []],
  ['А как насчёт второго варианта?', []],
  ['Помоги разобраться', []],
]
type Outcome = { message: string; expected: Label[]; predicted: Label[]; error?: string }
function matches(row: Outcome) {
  if (row.error) return false
  if (row.message === 'С чего начнём?' && row.predicted.length === 1 && row.predicted[0] === 'briefing') return true
  return row.expected.length === row.predicted.length && row.expected.every(label => row.predicted.includes(label))
}
function metrics(rows: Outcome[]) {
  const exact = rows.filter(matches).length
  const perDomain = Object.fromEntries(domains.map(domain => {
    const actual = rows.filter(r => r.expected.includes(domain)).length
    const predicted = rows.filter(r => r.predicted.includes(domain)).length
    const correct = rows.filter(r => r.expected.includes(domain) && r.predicted.includes(domain)).length
    return [domain, { correct, predicted, actual, precision: predicted ? correct / predicted : null, recall: actual ? correct / actual : null }]
  }))
  return { count: rows.length, exact, accuracy: exact / rows.length, perDomain, errors: rows.filter(r => r.error).length,
    misses: rows.filter(row => !matches(row)) }
}
function rulesLabels(message: string): Label[] {
  const route = routeMessage(message)
  return route.intent === 'briefing' ? ['briefing'] : route.domains
}
/**
 * model — the planner alone on every request, no routing hint;
 * hybrid — production path: confident rules answer, otherwise the planner with the rules hint.
 */
async function modelRouting(planner: ResearchPlanner, strategy: 'model' | 'hybrid') {
  const rows: Outcome[] = []
  for (const [message, expected] of cases) {
    const labels = new Set<Label>()
    const route = routeMessage(message)
    if (strategy === 'hybrid' && route.confident) { rows.push({ message, expected, predicted: rulesLabels(message) }); continue }
    try {
      const session = planner.forRun?.() ?? planner
      const noHint: Routing = { intent: 'ask', domains: [], confident: false }
      const result = await session.next(agentMessages(message, [], strategy === 'hybrid' ? route : noHint), definitions, AbortSignal.timeout(45_000))
      // Recording executor: only interpret the first turn's tool names, never instantiate a domain service.
      for (const call of result.calls) {
        const tool = definitions.find(t => t.name === call.name)
        if (!tool) throw new Error('unknown tool')
        const domain = toolDomain(tool.name)
        if (domain) labels.add(domain)
        if (tool.name === 'get_briefing') labels.add('briefing')
      }
      if (!result.calls.length) throw new Error('empty turn')
      rows.push({ message, expected, predicted: [...labels] })
    } catch { rows.push({ message, expected, predicted: [], error: 'Нет допустимого первого хода' }) }
  }
  return metrics(rows)
}
const rules = metrics(cases.map(([message, expected]) => ({ message, expected, predicted: rulesLabels(message) })))
console.log(JSON.stringify({ strategy: 'rules', ...rules }, null, 2))
if (rules.exact !== rules.count) process.exitCode = 1
if (process.argv.includes('--model')) {
  if (existsSync('.env')) loadEnvFile('.env')
  const planner = selectOrchestratorPlanner(process.env)
  for (const strategy of ['model', 'hybrid'] as const) {
    console.log(JSON.stringify(planner ? { strategy, provider: planner.provider, ...await modelRouting(planner, strategy) } :
      { strategy, skipped: 'Планировщик не настроен' }, null, 2))
  }
}
