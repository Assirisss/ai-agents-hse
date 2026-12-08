// Same synthetic search index, clock and tool budgets for both research modes.
import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { runResearchAgent } from '../trends/agent.js'
import { TrendMemory } from '../trends/memory.js'
import { OpenRouterPlanner } from '../trends/planner.js'
import type { WebResearch } from '../trends/web.js'
import { evaluationPage, evaluationReport } from './fixtures.js'

const page = evaluationPage
const cases = [
  { topic: 'Капсульный гардероб', expected: true, pages: [page('journal'), page('review')] },
  { topic: 'Дневники тренировок', expected: false, pages: [page('journal'), page('copy', { title: page('journal').title })] },
  { topic: 'Мобильные календари', expected: false, pages: [page('first', { publisherId: 'group' }), page('second', { publisherId: 'group' })] },
  { topic: 'Фото чеков', expected: false, pages: [page('undated', { publishedAt: null }), page('archive', { publishedAt: '2024-01-01' })] },
  { topic: 'Учёт расходов', expected: false, pages: [page('index', { readable: false }), page('catalog', { readable: false })] },
  { topic: 'Планирование задач', expected: true, pages: [page('index', { readable: false }), page('journal')] },
]

const live = process.argv.includes('--model')
if (live && existsSync('.env')) loadEnvFile('.env')
const key = process.env.OPENROUTER_API_KEY?.trim()
if (live && !key) throw new Error('Для сравнения с моделью нужен OPENROUTER_API_KEY.')
const model = process.env.TREND_OPENROUTER_MODEL || process.env.OPENROUTER_MODEL || 'openrouter/free'
const planner = live ? new OpenRouterPlanner(key!, model) : undefined

for (const scenario of cases) {
  const corpus = scenario.pages.map(p => ({ ...p, title: p.title.replace('AI agents research', scenario.topic),
    text: `${scenario.topic}. На синтетической выборке сравнили две версии приложения.`,
    snippet: `${scenario.topic}. Отчёт о сравнении двух версий приложения.` }))
  const web: WebResearch = {
    provider: 'fixed-corpus',
    async search() { return corpus.map(p => ({ ...p, read: false, text: undefined })) },
    async read(item) {
      const source = corpus.find(p => p.id === item.id)
      if (!source?.readable) throw new Error('Текст недоступен')
      return { ...source }
    },
  }
  for (const mode of live ? ['workflow', 'model'] : ['workflow']) {
    const memory = new TrendMemory()
    try {
      const report = evaluationReport()
      report.request.query = scenario.topic
      const { agent } = await runResearchAgent(report, memory.profile('benchmark'), memory, web, mode === 'model' ? planner : undefined)
      const metrics = agent.metrics!
      const sufficient = agent.quality!.sufficient
      const completed = agent.status === 'completed' && (mode === 'workflow' || agent.steps.some(s => s.tool === 'finish_research' && s.status === 'ok'))
      console.log(JSON.stringify({ topic: scenario.topic, mode, expected: scenario.expected, sufficient, completed,
        success: completed && sufficient === scenario.expected, falsePositive: sufficient && !scenario.expected,
        durationMs: metrics.durationMs, searches: metrics.searches, reads: metrics.reads, tools: metrics.toolCalls,
        tokens: mode === 'model' && !metrics.promptTokens && !metrics.completionTokens ? null : metrics.promptTokens + metrics.completionTokens,
        models: metrics.models, stop: agent.stopReason }))
    } finally { memory.close() }
  }
}
