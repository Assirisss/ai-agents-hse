import type { FinanceStore } from '../../finance/store.js'
import { decimalRubles, sumKopecks } from '../../finance/money.js'
import { moscowToday } from '../../finance/schema.js'
import type { HealthStore } from '../../health/store.js'
import type { PlanningStore } from '../../planning/store.js'
import { localDate } from '../../planning/time.js'
import { isOverdue, taskDueDate } from '../../planning/agenda.js'
import type { TrendMemory } from '../../trends/memory.js'
import { keywords } from '../evidence.js'
import { digest, normalize, type Attrs, type Contribution, type Node, type Domain } from '../graph/types.js'
import type { SourceHit } from './types.js'

export type Module = Exclude<Domain, 'all'>
export type ModuleRecord = Contribution
export type Aggregate = 'expense_total' | 'overdue_tasks' | 'workout_count'
export type ModuleQuery = ({ module: 'finance'; aggregate: 'expense_total' } | { module: 'planning'; aggregate: 'overdue_tasks' } |
  { module: 'health'; aggregate: 'workout_count' }) & { month?: string; filter?: string }
export interface ModuleSource {
  module: Module
  available(): boolean
  records(profile: string, now: Date): AsyncIterable<ModuleRecord>
  aggregate?(profile: string, query: ModuleQuery, now: Date): Promise<SourceHit[]>
}
type Stores = { planning?: Pick<PlanningStore, 'settings' | 'tasks' | 'events'>; finance?: Pick<FinanceStore, 'readLedger'>; health?: Pick<HealthStore, 'list'>; trends?: Pick<TrendMemory, 'moduleContexts'> }
type Neighbor = [string, Node]
function record(domain: Module, type: string, key: string, name: string, text: string, attrs: Attrs = {}, neighbors: Neighbor[] = []): ModuleRecord {
  const root = { type, key, name, attrs }
  const id = ['module', domain, type, key].join(':')
  if (typeof attrs.date === 'string' && attrs.date) neighbors.push(['on_date', { type: 'date', name: attrs.date }])
  return { domain, root, links: neighbors.map(([relation, to]) => ({ from: root, relation, to })),
    hit: { id, kind: 'modules', title: name, read: true, snippet: text.slice(0, 500), text } }
}
export function moduleSources(stores: Stores): ModuleSource[] {
  const sources: ModuleSource[] = []
  function add(module: Module, records: ModuleSource['records']) {
    sources.push({ module, available: () => true, records, aggregate: (p, query, now) => query.module === module ? computeAggregate(records(p, now), query, now) : Promise.resolve([]) })
  }
  const { planning, finance, health, trends } = stores
  if (planning) add('planning', async function* (profile, now) {
    const zone = planning.settings(profile).timeZone
    for (const t of planning.tasks(profile)) {
      const date = taskDueDate(t, zone) || ''
      const attrs = { project: t.project, due: t.due || '', date, status: t.status, overdue: isOverdue(t, now, zone) }
      yield record('planning', 'task', t.id, t.title, [t.title, t.project, t.due, t.status, t.notes].filter(Boolean).join(' · '), attrs,
        t.project ? [['part_of', { type: 'project', name: t.project }]] : [])
    }
    for (const e of planning.events(profile)) if (!e.cancelled) {
      yield record('planning', 'event', e.id, e.title, [e.title, e.start, e.end, e.location, e.description].filter(Boolean).join(' · '),
        { start: e.start, end: e.end, date: e.allDay ? e.start : localDate(new Date(e.start), e.timeZone), recurrence: e.rrule || '' })
    }
  })
  if (finance) add('finance', async function* (profile) {
    const { accounts, categories, operations } = await finance.readLedger(profile)
    const account = new Map(accounts.map(a => [a.id, { type: 'account', key: a.id, name: a.name }]))
    const category = new Map(categories.map(c => [c.id, { type: 'category', key: c.id, name: c.name }]))
    for (const a of accounts) yield record('finance', 'account', a.id, a.name, a.name + ' · ' + decimalRubles(a.balance) + ' RUB', { balanceKopecks: a.balance })
    for (const c of categories) yield record('finance', 'category', c.id, c.name, c.name + ' · ' + c.kind)
    for (const op of operations) {
      if (op.status !== 'posted') continue
      const cat = category.get(op.categoryId || ''), acc = account.get(op.accountId), destination = account.get(op.destinationAccountId || '')
      const neighbors: Neighbor[] = []
      if (cat) neighbors.push(['category', cat])
      if (acc) neighbors.push(['account', acc])
      if (destination) neighbors.push(['destination', destination])
      // The ledger has free text but no merchant or budget columns. Accept explicit labels only.
      const labels = [...op.description.matchAll(/(?:^|[;\n])\s*(продавец|магазин|merchant|бюджет|budget)\s*:\s*([^;\n]+)/giu)]
      for (const [, field, value] of labels) {
        const budget = /budget|бюджет/iu.test(field)
        neighbors.push([budget ? 'budget' : 'at', { type: budget ? 'budget' : 'merchant', name: value.trim() }])
      }
      const title = op.description || cat?.name || op.kind
      const text = [title, op.date, decimalRubles(op.amount) + ' RUB', cat?.name, acc?.name, destination?.name].filter(Boolean).join(' · ')
      yield record('finance', op.kind, op.id, title, text, { amountKopecks: op.amount, date: op.date, category: cat?.name || '' }, neighbors)
    }
  })
  if (health) add('health', async function* (profile) {
    for (const e of health.list(profile, 'exercises')) yield record('health', 'exercise', e.id, e.name, e.name + ' · ' + e.kind)
    for (const w of health.list(profile, 'workouts')) {
      const entries = w.entries.map(e => [e.exercise.name, ...e.sets.map(s => s.reps + ' × ' + s.weight + ' кг'), e.minutes && e.minutes + ' мин'].filter(Boolean).join(' '))
      yield record('health', 'workout', w.id, w.name, [w.name, w.date, ...entries, w.note].filter(Boolean).join(' · '), { date: w.date },
        w.entries.map(e => ['includes', { type: 'exercise', key: e.exerciseId, name: e.exercise.name }]))
    }
    for (const m of health.list(profile, 'meals')) yield record('health', 'meal', m.id, m.name || m.kind,
      [m.name || m.kind, m.date, ...m.items.map(i => i.product.name + ' ' + i.grams + ' г'), m.note].filter(Boolean).join(' · '), { date: m.date },
      m.items.map(i => ['includes', { type: 'product', key: i.productId, name: i.product.name }]))
    for (const m of health.list(profile, 'wellbeing')) yield record('health', 'metric', m.id, 'Самочувствие', [m.date, 'Самочувствие ' + m.score, m.note].filter(Boolean).join(' · '), { date: m.date, score: m.score })
  })
  if (trends) add('wardrobe', async function* (profile) {
    for (const s of trends.moduleContexts(profile)) if (s.module === 'wardrobe') {
      yield record('wardrobe', 'summary', 'trends', s.source, [s.source, ...s.facts].join('\n'), { date: s.updatedAt.slice(0, 10) })
    }
  })
  return sources
}

export function rankRecords(q: string, records: SourceHit[]) {
  const terms = keywords(normalize(q)).filter(t => t.length > 1)
  return records.map(hit => ({ hit, score: terms.filter(t => normalize(hit.text || hit.snippet).includes(t)).length }))
    .filter(r => r.score).sort((a, b) => b.score - a.score || a.hit.id.localeCompare(b.hit.id)).slice(0, 8).map(r => r.hit)
}

const months = ['январь|январе', 'февраль|феврале', 'март|марте', 'апрель|апреле', 'май|мае', 'июнь|июне',
  'июль|июле', 'август|августе', 'сентябрь|сентябре', 'октябрь|октябре', 'ноябрь|ноябре', 'декабрь|декабре']
type Intent = { module: Module; aggregate: Aggregate; query?: ModuleQuery }
export function aggregateIntent(question: string, now: Date): Intent | undefined {
  const q = normalize(question).replace(/[?!.]+$/u, '').trim()
  const spend = /^(?:сколько (?:я )?(?:потратил|тратил|заплатил)[аи]?(?: |$)|(?:сумма|итого) (?:моих )?расходов)/u.test(q)
  const late = /просроч|overdue/u.test(q) && /задач|task/u.test(q)
  const workouts = /сколько.*трениров|число трениров/u.test(q)
  if (!spend && !late && !workouts) return
  if (late) {
    const base = { module: 'planning', aggregate: 'overdue_tasks' } as const
    const after = /^(?:какие |сколько |покажи )?(?:мои )?(?:задачи|задач)(?: проекта (.+?))? просрочен[ыо]$/u.exec(q.replace('у меня ', ''))
    const before = /^(?:какие |сколько |покажи )?(?:мои )?просроченн(?:ые|ых) задач[и]?(?: (?:в проекте|проекта) (.+))?$/u.exec(q.replace('у меня ', ''))
    const match = after || before
    if (!match) return base
    return { ...base, query: { ...base, filter: match[1] } }
  }
  const base = spend ? { module: 'finance', aggregate: 'expense_total' } as const : { module: 'health', aggregate: 'workout_count' } as const
  const today = moscowToday(now)
  let month: string | undefined
  let remainder = q
  const period = new RegExp('(?:^|\\s)(?:в|за)\\s+(' + months.join('|') + ')(?:\\s+(20\\d{2})(?:\\s+года?)?)?(?=$|\\s)', 'u').exec(q)
  if (period) {
    const number = months.findIndex(m => m.split('|').includes(period[1])) + 1
    const year = period[2] || String(Number(today.slice(0, 4)) - Number(number > Number(today.slice(5, 7))))
    month = year + '-' + String(number).padStart(2, '0')
    remainder = q.replace(period[0], '').trim()
  }
  if (/(?:в этом|за этот|в текущем) месяц[е]?/u.test(remainder)) {
    month = today.slice(0, 7)
    remainder = remainder.replace(/(?:в этом|за этот|в текущем) месяц[е]?/u, '').trim()
  }
  // Consume the whole supported wording so an unknown period/filter cannot broaden the total.
  const match = spend
    ? /^(?:сколько (?:я )?(?:потратил[аи]?|тратил[аи]?|заплатил[аи]?)|(?:сумма|итого) расходов)(?: на (.+))?$/u.exec(remainder)
    : /^(?:сколько (?:было )?тренировок(?: было)?|число тренировок)$/u.exec(remainder)
  if (!match || match[1] && /(?:\s(?:за|с|до|кроме|по|в|и|или)\s|вчера|сегодня)/u.test(match[1])) return base
  return { ...base, query: { ...base, month, filter: match[1] } }
}

async function computeAggregate(records: AsyncIterable<ModuleRecord>, query: ModuleQuery, now: Date): Promise<SourceHit[]> {
  const rows: ModuleRecord[] = []
  const matches = new Set<string>()
  const filter = normalize(query.filter || '')
  for await (const r of records) {
    const attrs = r.root.attrs || {}
    const category = normalize(String(attrs.category || ''))
    const merchant = r.links.some(e => e.relation === 'at' && normalize(e.to.name) === filter)
    if (query.aggregate === 'expense_total') {
      if (filter && r.root.type === 'category' && normalize(r.root.name) === filter) matches.add('category:' + r.root.key)
      if (filter && merchant) matches.add('merchant')
      if (r.root.type !== 'expense' || filter && category !== filter && !merchant) continue
    } else if (query.aggregate === 'overdue_tasks') {
      if (r.root.type !== 'task' || filter && normalize(String(attrs.project)) !== filter) continue
      matches.add('project')
      if (!attrs.overdue) continue
    } else if (r.root.type !== 'workout') continue
    if (!query.month || String(attrs.date).startsWith(query.month + '-')) rows.push(r)
  }
  if (filter && matches.size !== 1) return []
  rows.sort((a, b) => a.hit.id.localeCompare(b.hit.id))
  const value = query.aggregate === 'expense_total' ? sumKopecks(rows.map(r => Number(r.root.attrs!.amountKopecks))) : rows.length
  const title = query.aggregate === 'expense_total' ? 'Расходы' : query.aggregate === 'workout_count' ? 'Тренировки' : 'Просроченные задачи'
  const answer = aggregateSentence(query, value, rows.length, now)
  const details = rows.map(r => r.hit)
  const text = [answer, ...details.map(h => h.id + ' · ' + h.text)].join('\n')
  return [{ id: 'aggregate-' + digest(JSON.stringify(query)), kind: 'modules', title, text, read: true, snippet: answer,
    aggregate: { name: query.aggregate, value, unit: query.aggregate === 'expense_total' ? 'kopecks' : 'count' }, evidenceRefs: details.map(h => h.id) }, ...details]
}


/** Plain Russian for a computed aggregate: «Расходы за ноябрь 2026 — 36 999 ₽», «Просроченных задач нет (на 9 декабря 2026)». */
function aggregateSentence(query: { aggregate: string; filter?: string; month?: string }, value: number, count: number, now: Date) {
  const period = query.month
    ? 'за ' + new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(query.month + '-01T00:00:00Z')).replace(/\s*г\.$/u, '')
    : 'за весь период'
  if (query.aggregate === 'expense_total') {
    const subject = 'Расходы' + (query.filter ? ' по категории «' + query.filter + '»' : '')
    if (!count) return subject + ' ' + period + ' не записаны.'
    return subject + ' ' + period + ' — ' + new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value / 100) + ' ₽.'
  }
  if (query.aggregate === 'workout_count') return 'Тренировок ' + period + ': ' + value + '.'
  const day = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' }).format(now).replace(/\s*г\.$/u, '')
  const where = query.filter ? ' в проекте «' + query.filter + '»' : ''
  return (value ? 'Просроченных задач' + where + ': ' + value : 'Просроченных задач' + where + ' нет') + ' (на ' + day + ').'
}
