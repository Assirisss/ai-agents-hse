import type { BriefingFact, DomainSnapshot, OrchestratorDomain } from '../../../shared/orchestrator.js'
import { daySummary, healthStats } from '../../../shared/health-math.mjs'
import type { FinanceEvidence } from '../../../shared/finance.js'
import type { CalendarSuggestion } from '../../../shared/planning.js'
import { analysisPeriods, possibleDuplicateExpenses } from '../finance/analysis.js'
import { moscowToday, paymentOccurrence } from '../finance/schema.js'
import { formatMoney } from '../finance/money.js'
import type { FinanceService } from '../finance/service.js'
import type { PaymentService } from '../finance/payments.js'
import type { HealthService } from '../health/service.js'
import type { PlanningService } from '../planning/service.js'
import { addDays, atLocalTime, daysBetween, humanDate, localDate, localTime } from '../planning/time.js'
import type { ResearchService } from '../research/service.js'
import type { WardrobeStore } from '../wardrobe/store.js'
import type { WardrobeWeatherService } from '../wardrobe/weather.js'

export const titles = {
  planning: 'Дела и календарь', finance: 'Финансы', wardrobe: 'Гардероб', health: 'Спорт и питание', research: 'Исследования',
}
export interface SignalServices {
  planning?: Pick<PlanningService, 'store' | 'brief' | 'ask' | 'suggestions'>
  finance?: Pick<FinanceService, 'stats' | 'store'>
  payments?: Pick<PaymentService, 'list'>
  health?: Pick<HealthService, 'store' | 'assist'>
  wardrobeStore?: Pick<WardrobeStore, 'garments' | 'plans' | 'outfits' | 'wears' | 'wishlist'>
  weather?: Pick<WardrobeWeatherService, 'forecast'>
  research?: Pick<ResearchService, 'history' | 'research' | 'trendMemory'>
}
// Numbers remain in domain units. Only the formatted snapshot crosses the HTTP boundary.
export interface Signals {
  overdue?: number
  overload?: boolean
  timed?: number
  window?: { minutes: number; start: string; end: string }
  calendarSuggestions?: CalendarSuggestion[]
  gap?: number
  spending?: { expense: number; previousExpense: number; from: string; to: string; previousFrom: string; previousTo: string }
  duplicate?: FinanceEvidence | null
  payment?: { id: string; date: string; title: string; amount: number | null; occurrence: string }
  overduePayment?: Signals['payment']
  outfit?: boolean
  weather?: { rain: boolean; snow: boolean; tMin: number; tMax: number }
}
export type Observation = { snapshot: DomainSnapshot; signals: Signals }
export type ReadContext = { profile: string; date: string; zone: string; now: Date; includeDuplicateReview?: boolean }

export function within<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function observation(domain: OrchestratorDomain, status: DomainSnapshot['status'], headline: string,
  facts: BriefingFact[] = [], signals: Signals = {}, asOf: string | null = null, note?: string): Observation {
  return { snapshot: { domain, title: titles[domain], status, headline, facts, asOf, ...(note && { note }) }, signals }
}
const fact = (id: string, label: string, value: string | number): BriefingFact => ({ id, label, value: String(value) })
const unavailable = (domain: OrchestratorDomain, note = 'Раздел не подключён.') => observation(domain, 'unavailable', 'Нет доступа к данным', [], {}, null, note)

function planningSignals({ planning }: SignalServices, { profile, date, zone, now }: ReadContext) {
  if (!planning) return unavailable('planning')
  const day = planning.brief(profile, date)
  const count = day.events.length + day.allDay.length
  const remaining = day.events.filter(event => Date.parse(event.end) > now.getTime()).length
  const next = day.events.find(event => Date.parse(event.start) >= now.getTime())
  const largest = day.freeSlots.reduce<typeof day.freeSlots[number] | undefined>((best, slot) => !best || slot.minutes > best.minutes ? slot : best, undefined)
  const window = largest && { minutes: largest.minutes, start: localTime(new Date(largest.start), zone), end: localTime(new Date(largest.end), zone) }
  const today = date === localDate(now, zone)
  const facts = [
    fact('planning.date', 'День календаря', date), fact('planning.events', 'События', count),
    fact('planning.timed', 'Встречи, которые ещё не закончились', remaining),
    fact('planning.due', 'Задачи со сроком в этот день', day.tasksDue.length),
    fact('planning.conflicts', 'Пересечения', day.conflicts.length),
  ]
  if (today) facts.push(fact('planning.overdue', 'Просроченные задачи', day.overdue.length),
    fact('planning.overload', 'Задачи помещаются в рабочий день', day.overload ? 'нет' : 'да'))
  if (next) facts.push(fact('planning.next', 'Ближайшее событие', localTime(new Date(next.start), zone) + ' · ' + next.title))
  if (window) facts.push(fact('planning.window', 'Самое длинное свободное окно', window.start + '–' + window.end + ' · ' + window.minutes + ' мин'))
  const suggestions = today ? planning.suggestions(profile, day, now) : []
  for (const suggestion of suggestions) {
    const start = new Date(suggestion.start), end = new Date(suggestion.end)
    facts.push(fact('planning.block.' + suggestion.target.kind, suggestion.title,
      localDate(start, zone) + ' · ' + localTime(start, zone) + '–' + localTime(end, zone)))
  }
  const counts = [
    count && 'Событий — ' + count,
    day.tasksDue.length && 'Задач к сроку — ' + day.tasksDue.length,
    day.overdue.length && 'Просрочено — ' + day.overdue.length,
  ].filter(Boolean)
  return observation('planning', counts.length ? 'ok' : 'empty', (counts.join('. ') || 'Свободный день') + '.', facts,
    { overdue: day.overdue.length, overload: day.overload, timed: remaining, window, calendarSuggestions: suggestions }, day.generatedAt)
}

async function financeSignals({ finance, payments }: SignalServices, { profile, date, zone, now, includeDuplicateReview }: ReadContext) {
  if (!finance) return unavailable('finance', 'Финансовый сервис не подключён.')
  const first = date.slice(0, 7) + '-01'
  const last = addDays(first, -1)
  const previousFirst = last.slice(0, 7) + '-01'
  const previousEnd = last.slice(0, 8) + (date.slice(8) < last.slice(8) ? date.slice(8) : last.slice(8))
  const period = (previousFirst === previousEnd ? '' : '1–') + humanDate(previousEnd, false)
  const comparisonDate = date < moscowToday(now) ? date : moscowToday(now)
  const comparison = analysisPeriods({ kind: 'changes' }, comparisonDate)
  const { period: range, previousPeriod } = comparison
  const [current, previous, obligations, comparable, ledger] = await Promise.all([
    finance.stats(profile, first, date), finance.stats(profile, previousFirst, previousEnd), payments?.list(profile),
    range.from === first && range.to === date ? undefined : finance.stats(profile, range.from, range.to),
    includeDuplicateReview !== false && date === localDate(now, zone) ? finance.store.readLedger(profile) : undefined,
  ])
  const previousComparable = previousPeriod.from === previousFirst && previousPeriod.to === previousEnd
    ? previous : await finance.stats(profile, previousPeriod.from, previousPeriod.to)
  const spending = { expense: (comparable ?? current).expense, previousExpense: previousComparable.expense,
    ...range, previousFrom: previousPeriod.from, previousTo: previousPeriod.to }
  const matches = ledger && possibleDuplicateExpenses(ledger.operations.filter(item => item.date >= addDays(comparisonDate, -6) && item.date <= comparisonDate))[0]
  const duplicate = matches?.[0]
  const ids = matches?.map(item => item.id) ?? []
  const unpaid = obligations?.filter(item => item.status === 'active' && item.recordedOccurrence?.key !== paymentOccurrence(item)).map(item => {
    const due = atLocalTime(item.dueDate, item.time, 'Europe/Moscow')
    return { ...item, occurrence: paymentOccurrence(item), dueDate: localDate(due, zone), time: localTime(due, zone) }
  })
  const upcoming = unpaid?.filter(item => item.dueDate >= date && item.dueDate <= addDays(date, 7))
  const nearest = upcoming?.[0]
  const overdue = date === localDate(now, zone) ? unpaid?.find(item => item.dueDate < date) : undefined
  const facts = [
    fact('finance.income', 'Доходы с начала месяца', formatMoney(current.income)),
    fact('finance.expense', 'Расходы с начала месяца', formatMoney(current.expense)),
    fact('finance.previousIncome', 'Доходы за ' + period, formatMoney(previous.income)),
    fact('finance.previousExpense', 'Расходы за ' + period, formatMoney(previous.expense)),
  ]
  if (upcoming) facts.push(fact('finance.payments', 'Предстоящие платежи (7 дней)', upcoming.length))
  for (const item of upcoming?.slice(0, 5) ?? []) facts.push(fact('finance.payment.' + item.id, item.dueDate + ' ' + item.time,
    item.title + (item.amount === null ? '' : ' · ' + formatMoney(item.amount))))
  if (overdue) facts.push(fact('finance.payment.' + overdue.id, 'Просрочен с ' + overdue.dueDate,
    overdue.title + (overdue.amount === null ? '' : ' · ' + formatMoney(overdue.amount))))
  if (comparable || previousComparable !== previous) facts.push(
    fact('finance.comparableExpense', 'Расходы за ' + range.from + ' — ' + range.to, formatMoney(spending.expense)),
    fact('finance.comparablePreviousExpense', 'Расходы за ' + previousPeriod.from + ' — ' + previousPeriod.to, formatMoney(spending.previousExpense)),
  )
  if (duplicate) facts.push(fact('finance.duplicate', 'Совпавшие расходы за ' + duplicate.date,
    `${ids.length} × ${formatMoney(duplicate.amount)} · ${duplicate.description}`))
  const totals = [
    current.income && 'доходы ' + formatMoney(current.income),
    current.expense && 'расходы ' + formatMoney(current.expense),
  ].filter(Boolean)
  return observation('finance', 'ok', 'С начала месяца ' + (totals.join(', ') || 'доходов и расходов нет') + '.',
    facts, { spending, duplicate: duplicate ? { label: 'Возможные дубли расходов', count: ids.length, operationIds: ids,
      filter: { from: duplicate.date, to: duplicate.date, kind: 'expense', operationIds: ids } } : null,
      payment: nearest && { ...nearest, date: nearest.dueDate },
      overduePayment: overdue && { ...overdue, date: overdue.dueDate } },
    now.toISOString(), !payments ? 'Напоминания о платежах не подключены.' : undefined)
}

function healthSignals({ health }: SignalServices, { profile, date, now }: ReadContext) {
  if (!health) return unavailable('health')
  const { store } = health
  const state = store.transaction(() => ({ workouts: store.list(profile, 'workouts'), meals: store.list(profile, 'meals'), settings: store.settings(profile),
    exercises: [], products: [], templates: [], wellbeing: store.list(profile, 'wellbeing') }), 'read')
  const today = daySummary(state, date)
  const week = healthStats(state, date, 7)
  const last = state.workouts.reduce((latest, item) => item.date <= date && item.date > latest ? item.date : latest, '')
  const gap = last ? daysBetween(last, date) : undefined
  const goal = state.settings?.goals.calories
  const kcal = Math.round(today.nutrition.calories)
  const calories = today.meals.length ? kcal + ' ккал' : 'нет записей'
  const facts = [fact('health.workouts', 'Тренировки за день', today.workouts.length || 'нет записей'),
    fact('health.meals', 'Приёмы пищи', today.meals.length || 'нет записей'), fact('health.kcal', 'Питание', calories),
    fact('health.week', 'Тренировки за 7 дней', last ? week.workoutCount : 'нет записей')]
  if (goal != null) facts.push(fact('health.goal', 'Дневная цель', goal + ' ккал'))
  if (gap !== undefined) facts.push(fact('health.gap', 'Дней с последней тренировки', gap))
  const recorded = [
    today.workouts.length && 'Тренировок — ' + today.workouts.length,
    today.meals.length && ('Приёмов пищи — ' + today.meals.length + (kcal ? ' (' + calories + ')' : '')),
    today.wellbeing && 'Есть запись о самочувствии',
  ].filter(Boolean)
  return observation('health', today.meals.length || last || today.wellbeing ? 'ok' : 'empty',
    (recorded.join('. ') || 'Записей за день пока нет') + '.', facts, { gap }, now.toISOString())
}

async function wardrobeSignals({ wardrobeStore, weather }: SignalServices, { profile, date }: ReadContext) {
  if (profile !== 'default') return unavailable('wardrobe', 'Каталог гардероба принадлежит профилю default.')
  if (!wardrobeStore) return unavailable('wardrobe')
  const plan = wardrobeStore.plans().find(item => item.date === date)
  const outfit = plan && wardrobeStore.outfits().find(item => item.id === plan.outfitId)
  const headline = outfit ? 'Запланирован образ «' + outfit.name + '».' : 'Образ на день не выбран.'
  const facts = [fact('wardrobe.outfit', 'Образ', outfit?.name ?? 'не выбран')]
  let forecast
  try { forecast = weather && await within(weather.forecast(), AbortSignal.timeout(3900)) }
  catch {
    return observation('wardrobe', 'error', headline, facts, { outfit: Boolean(outfit) }, plan?.createdAt ?? null,
      'Прогноз погоды временно недоступен.')
  }
  const day = forecast?.days.find(item => item.date === date)
  if (day) facts.push(fact('wardrobe.weather', forecast!.city, `${day.label}, ${day.tMin}…${day.tMax} °C, осадки ${day.precipMm} мм`))
  return observation('wardrobe', outfit || day ? 'ok' : 'empty', headline, facts, { outfit: Boolean(outfit), weather: day },
    day ? forecast!.updatedAt : plan?.createdAt ?? null, !day ? 'Нет прогноза на выбранную дату.' : undefined)
}

function researchSignals({ research }: SignalServices, { profile, date, zone }: ReadContext) {
  if (!research) return unavailable('research')
  const items = [...research.history(profile).map(item => ({ id: item.researchId, title: item.question, at: item.createdAt })),
    ...research.trendMemory.recall(profile, '', 'live').map(item => ({ id: item.id, title: item.query || item.summary, at: item.createdAt }))]
    .filter(item => localDate(new Date(item.at), zone) <= date)
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3)
  const facts = items.map(item => fact('research.' + item.id, localDate(new Date(item.at), zone), item.title))
  return observation('research', items.length ? 'ok' : 'empty', items[0]?.title ?? 'Сохранённых исследований пока нет.', facts, {}, items[0]?.at ?? null)
}

const readers = { planning: planningSignals, finance: financeSignals, health: healthSignals, wardrobe: wardrobeSignals, research: researchSignals }
export async function readSection(domain: OrchestratorDomain, services: SignalServices, context: ReadContext): Promise<Observation> {
  const timeout = AbortSignal.timeout(4000)
  try { return await within(Promise.resolve().then(() => readers[domain](services, context)), timeout) }
  catch {
    const note = timeout.aborted ? 'Раздел не ответил за 4 секунды.' : 'Не удалось прочитать данные раздела.'
    return observation(domain, 'error', 'Данные временно недоступны', [], {}, null, note)
  }
}
