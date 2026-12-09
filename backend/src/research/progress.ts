import type { ResearchProgressEvent } from '../../../shared/research.js'

export type StepDetails = Partial<Pick<ResearchProgressEvent, 'source' | 'query' | 'title' | 'host' | 'phase' | 'count' | 'coverage'>>
export function describeStep(tool: string, details: StepDetails): Pick<ResearchProgressEvent, 'step' | 'label' | 'phase'> {
  const phase = tool.replace(/^model_/, '')
  if (tool.startsWith('model_')) return { step: 'model', phase, label: ({
    plan: 'Составляю план поиска', resolve: 'Уточняю тему продолжения', refine: 'Уточняю поиск', finish: 'Готовлю ответ по источникам', save: 'Выбираю материалы для базы знаний',
  } as Record<string, string>)[phase] || 'Обрабатываю вопрос' }
  if (tool === 'read_source') return { step: 'read', label: 'Читаю ' + (details.host || details.title || 'источник') }
  if (tool === 'assess_evidence' || tool === 'finish_research') return { step: tool === 'finish_research' ? 'finish' : 'assess', label: 'Проверяю цитаты' }
  if (tool === 'plan_research') return { step: 'plan', label: 'Проверяю план поиска' }
  if (tool === 'save_to_knowledge' || tool === 'index_knowledge') return { step: 'save', label: 'Сохраняю материалы в базу знаний' }
  if (tool === 'collect_trend_signals') return { step: 'search', label: 'Проверяю публикации в RSS-лентах' }
  const where: Record<string, string> = { web: 'в интернете', news: 'в новостях', papers: 'в научных статьях', wikipedia: 'в Википедии', knowledge: 'в базе знаний',
    graph: 'в графе знаний', memory: 'в прошлых исследованиях', rss: 'в RSS-лентах', modules: 'в записях раздела' }
  return { step: 'search', label: 'Ищу ' + (where[details.source || ''] || 'в источниках') + (details.query ? ' «' + details.query + '»' : '') }
}
