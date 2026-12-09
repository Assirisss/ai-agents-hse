import type { ResearchTrends } from '../../../shared/research.js'
import type { Evidence, TrendProfile, TrendRequest } from '../../../shared/trends.js'
import { sources, topics } from '../trends/catalog.js'
import type { FeedCollector } from '../trends/collector.js'
import type { TrendMemory } from '../trends/memory.js'
import { relevance } from '../trends/personalization.js'
import { normalizeEvidence, rankTrends } from '../trends/ranking.js'
import type { SourceHit } from './connectors/types.js'
import { english, keywords, terms } from './evidence.js'
import type { Request } from './schema.js'

export interface TrendCollection { trends: ResearchTrends; hits: SourceHit[]; gaps: string[]; fresh: Evidence[] }

export async function collectTrendEvidence(request: Request, now: Date, signal: AbortSignal, collector: FeedCollector,
  memory: TrendMemory, profile: TrendProfile): Promise<TrendCollection> {
  const en = english(request.question)
  const feeds = sources.filter(s => request.domain === 'all' || s.domains.some(d => d === request.domain))
  const collected = await collector.collect(feeds, signal)
  signal.throwIfAborted()
  const previous = memory.archived(profile.id).filter(a => feeds.some(f => f.id === a.sourceId))
  const originalDates = new Map(previous.map(a => [a.url, a.publishedAt]))
  const score = (a: Evidence) => relevance(a, profile, memory, 'live').score
  // Generic overview questions use the domain's whole feed sample.
  const overview = /^(?:тренд|тенденц|динамик|растут|раст[её]т|обзор|недел|последн|сейчас|покажи|новые|нового|trend|last$|past$|over$|the$|days?$)/u
  const domainWords = { all: [], health: ['здоров', 'спорт'], finance: ['финанс'], wardrobe: ['гардероб'], planning: ['планирован'] }[request.domain]
  const topic = request.question.replace(/\d+\s*(?:день|дня|дней|суток|days?)/giu, '')
  const query = keywords(topic).filter(w => !overview.test(w) && !domainWords.some(term => w.startsWith(term))).join(' ')
  const aliases = [['ии', 'ai', 'artificial intelligence', 'искусственн'], ['образован', 'учеб', 'education', 'teaching', 'learning', 'classroom']]
  const queryTerms = terms(query)
  const matches = (text: string) => {
    const tokens = terms(text)
    return queryTerms.every(term => {
      const group = aliases.find(group => group.some(a => term.startsWith(a)))
      return (group || [term]).some(a => a.includes(' ') ? text.toLowerCase().includes(a) :
        tokens.some(t => a.length < 3 ? t === a : t.startsWith(a)))
    })
  }
  const onTopic = (a: Evidence) => matches(a.title + ' ' + a.snippet)
  const fresh = collected.articles.filter(a => score(a) > 0 && onTopic(a))
  const raw = [...fresh.map(a => ({ ...a, publishedAt: originalDates.get(a.url) || a.publishedAt })), ...previous.filter(onTopic)]
  const options: TrendRequest = { mode: 'live', enableAi: false, domain: request.domain, query,
    windowDays: request.windowDays ?? 7, limit: 10 }
  const articles = normalizeEvidence(raw, { ...options, query: '' }, now).map(a => ({ a, score: score(a) }))
    .filter(row => row.score > 0).sort((a, b) => b.score - a.score)
  const scores = new Map(articles.map(row => [row.a.id, row.score]))
  const signals = rankTrends(articles.map(row => row.a), options, now).filter(s => {
    const topic = topics.find(t => t.id === s.id)
    return !query || !topic || matches(topic.title + ' ' + topic.terms.join(' '))
  }).map(s => {
    if (!en) return s
    const titles: Record<string, string> = { rates: 'Interest rates and inflation', assets: 'Assets and investment', strength: 'Strength training',
      recovery: 'Recovery and sleep', nutrition: 'Nutrition and protein', fashion: 'Collections and styling', wardrobe: 'Wardrobe and materials', planning: 'Task planning' }
    return { ...s, title: titles[s.id] || query || 'Other publications' }
  })
  const priority = (ids: string[]) => Math.max(...ids.map(id => scores.get(id)!))
  signals.sort((a, b) => Number(b.signal === 'rising') - Number(a.signal === 'rising') || priority(b.evidenceIds) - priority(a.evidenceIds))
  const trendHits: SourceHit[] = signals.map(s => {
    const label = { rising: 'рост в выборке', new: 'новая тема в выборке', watch: 'наблюдение' }[s.signal]
    const snippet = en ? `${s.title} — ${{ rising: 'rising in the sample', new: 'new in the sample', watch: 'under observation' }[s.signal]}. Mentions in ${options.windowDays} days: ${s.currentMentions}, previous period: ${s.previousMentions}. Publishers: ${s.sourceCount}. ${s.growthPercent === null ? 'No percentage with a zero baseline.' : 'Change: ' + s.growthPercent + '%.'}`
      : `${s.title} — ${label}. Упоминаний за ${options.windowDays} дн. — ${s.currentMentions}, за предыдущий период — ${s.previousMentions}. Издателей сейчас — ${s.sourceCount}. ` +
      (s.growthPercent === null ? 'Процент при нулевой базе не рассчитывается.' : `Изменение числа упоминаний — ${s.growthPercent}%.`)
    return { id: 'signal-' + s.id, kind: 'rss', title: s.title, snippet, read: true, evidenceRefs: s.evidenceIds }
  })
  const refs = new Set(signals.flatMap(s => s.evidenceIds))
  const publications: SourceHit[] = articles.filter(({ a }, i) => refs.has(a.id) || i < 8).map(({ a }) => ({
    id: a.id, kind: 'rss', title: a.title, url: a.url, publishedAt: a.publishedAt, snippet: a.snippet || a.title, publisherId: a.publisherId, read: false,
  }))
  const gaps = collected.sources.filter(s => s.status === 'error').map(s => 'Недоступна RSS-лента ' + s.name + '.')
  if (collected.sources.length && collected.sources.every(s => s.status === 'error') && !publications.length) throw new Error('Все RSS-ленты недоступны.')
  if (query && !publications.length) gaps.push(en ? 'No relevant RSS publication was found for this topic.' : 'В RSS-лентах нет публикаций по теме вопроса.')
  if (!feeds.length) gaps.push('Для этой области не настроены RSS-ленты.')
  if (!signals.length && (!query || publications.length)) gaps.push('В выборке нет тем с публикациями за текущее окно.')
  return { trends: { referenceTime: now.toISOString(), windowDays: options.windowDays, signals }, hits: [...trendHits, ...publications], gaps, fresh }
}
