import type { SourceSelection } from '../../../../shared/research'
import type { Domain } from './api'

export const sourceNames = {
  knowledge: 'Мои документы', memory: 'Память', modules: 'Данные разделов', graph: 'Граф знаний',
  web: 'Интернет', news: 'Новости', papers: 'Наука', rss: 'RSS',
} satisfies Record<SourceSelection, string>

export const domainNames = {
  all: 'Все области', planning: 'Дела и календарь', finance: 'Финансы', health: 'Спорт и питание', wardrobe: 'Гардероб',
} satisfies Record<Domain, string>

export function dateLabel(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function counted(count: number, forms: [string, string, string]) {
  const index = new Intl.PluralRules('ru').select(count)
  return count + ' ' + forms[index === 'one' ? 0 : index === 'few' ? 1 : 2]
}
