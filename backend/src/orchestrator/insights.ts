import { createHash } from 'node:crypto'
import type { Insight, InsightAction, InsightCheck, OrchestratorDomain } from '../../../shared/orchestrator.js'
import { atLocalTime, daysBetween, localDate, localTime } from '../planning/time.js'
import { formatMoney } from '../finance/money.js'
import { titles, type Observation } from './signals.js'

const workoutGapDays = 3
const workoutMinutes = 45
const paymentLeadDays = 3
const spendingGrowthPercent = 25
const cold = 5, hot = 27
const ask = (label: string, prompt: string): InsightAction => ({ kind: 'ask', label, prompt })
const severityRank = { warning: 0, suggestion: 1, info: 2 }
function paymentSuggestion(payment: NonNullable<Observation['signals']['payment']>, title: string) {
  const amount = payment.amount == null ? '' : ' · ' + formatMoney(payment.amount)
  return triggered('warning', ['finance.payment.' + payment.id], title,
    `${payment.title}${amount} · срок ${payment.date}.`,
    { kind: 'payment_draft', label: 'Уже оплатил — подготовить черновик', paymentId: payment.id, occurrence: payment.occurrence })
}

type Result = { status: 'clear' | 'skipped'; detail: string }
  | { status: 'triggered'; insight: Pick<Insight, 'severity' | 'title' | 'detail' | 'basedOn' | 'action'> }

const clear = (detail: string): Result => ({ status: 'clear', detail })
const skipped = (detail: string): Result => ({ status: 'skipped', detail })
function triggered(severity: Insight['severity'], basedOn: string[], title: string, detail: string, action: InsightAction): Result {
  return { status: 'triggered', insight: { severity, basedOn, title, detail, action } }
}

export function evaluateRules(observations: Observation[], profileId: string, date: string, now: Date, zone = 'Europe/Moscow', includeDuplicateReview = true) {
  const rows = new Map(observations.map(row => [row.snapshot.domain, row]))
  const facts = new Set(observations.flatMap(row => row.snapshot.facts.map(fact => fact.id)))
  const planning = rows.get('planning')?.signals, finance = rows.get('finance')?.signals, wardrobe = rows.get('wardrobe')?.signals
  const today = date === localDate(now, zone)
  const insights: Insight[] = []
  const checks: InsightCheck[] = []

  function check(rule: string, title: string, domains: OrchestratorDomain[], evaluate: () => Result, todayOnly = false) {
    const base = { rule, title, domains }
    if (todayOnly && !today) {
      checks.push({ ...base, status: 'skipped', detail: 'Проверяется только для сегодняшнего дня.' })
      return
    }
    for (const domain of domains) {
      const status = rows.get(domain)?.snapshot.status
      if (status === 'ok' || status === 'empty') continue
      const reason = status === 'error' ? 'временно недоступен' : status === 'unavailable' ? 'не подключён' : 'выключен в настройках сводки'
      checks.push({ ...base, status: 'skipped', detail: `Нет данных: раздел «${titles[domain]}» ${reason}.` })
      return
    }
    const result = evaluate()
    if (result.status !== 'triggered') {
      checks.push({ ...base, ...result })
      return
    }
    const { insight } = result
    const missing = insight.basedOn.find(id => !facts.has(id))
    if (missing) {
      const domain = domains.find(id => missing.startsWith(id + '.'))
      const source = domain ? `В разделе «${titles[domain]}»` : 'В сводке'
      checks.push({ ...base, status: 'skipped', detail: `${source} недостаточно данных для проверки.` })
      return
    }
    const evidence = observations.flatMap(row => row.snapshot.facts).filter(fact => insight.basedOn.includes(fact.id))
    const action = insight.action
    // Time windows move as the day advances. Keep snooze/dismiss tied to the task or meeting.
    const fingerprintInput = action?.kind === 'calendar_draft'
      ? [action.block.target, evidence.filter(fact => fact.id !== 'planning.block.' + action.block.target.kind),
        evidence.find(fact => fact.id === 'planning.block.' + action.block.target.kind)?.label,
        Date.parse(action.block.end) - Date.parse(action.block.start)]
      : [insight.detail, action, evidence]
    const fingerprint = createHash('sha256').update(JSON.stringify(fingerprintInput)).digest('hex')
    insights.push({ date, timeZone: zone, fingerprint, id: `${rule}:${profileId}:${date}`, rule, domains, ...insight })
    checks.push({ ...base, status: 'triggered', detail: insight.detail })
  }

  check('overdue_tasks', 'Просроченные задачи', ['planning'], () => {
    if (planning?.overdue === undefined) return skipped('В календаре нет данных о сроках задач.')
    if (!planning.overdue) return clear('Просроченных задач нет.')
    const suggestion = planning.calendarSuggestions?.find(item => item.target.kind === 'overdue_task')
    if (suggestion) {
      const { title, ...block } = suggestion
      return triggered('suggestion', ['planning.overdue', 'planning.block.overdue_task'], 'Есть время на просроченную задачу',
        `«${title}» · ${blockTime(block.start, block.end, zone)}.`, { kind: 'calendar_draft', label: 'Выделить время на задачу', block })
    }
    return triggered('warning', ['planning.overdue'], 'Есть просроченные задачи',
      'Прошёл срок у задач: ' + planning.overdue + '.', { kind: 'open', domain: 'planning', label: 'Открыть задачи' })
  }, true)
  check('overloaded_day', 'Перегрузка дня', ['planning'], () => {
    if (planning?.overload === undefined) return skipped('В календаре нет оценки загрузки дня.')
    if (!planning.overload) return clear('Задачи помещаются в свободное время.')
    return triggered('suggestion', ['planning.overload'], 'Задачи не помещаются в рабочий день',
      'Суммарная длительность задач больше оставшегося свободного времени.',
      ask('Пересмотреть план', today ? 'Помоги разгрузить сегодняшний день' : 'Помоги разгрузить день ' + date))
  }, true)
  check('workout_gap', 'Перерыв в тренировках', ['health', 'planning'], () => {
    const gap = rows.get('health')?.signals.gap
    if (gap === undefined) return skipped('В разделе «Спорт и питание» пока нет записей о тренировках.')
    if (gap < workoutGapDays) return clear(`Последняя тренировка ${gap} дн. назад — порог ${workoutGapDays} дн.`)
    const window = planning?.window
    if (!window || window.minutes < workoutMinutes) return clear(`Свободного окна от ${workoutMinutes} мин сегодня нет.`)
    const end = localTime(new Date(atLocalTime(date, window.start, zone).getTime() + workoutMinutes * 60000), zone)
    return triggered('suggestion', ['health.gap', 'planning.window'], 'Есть время на тренировку',
      `С последней записи прошло ${gap} дн. Свободное окно ${window.start}–${window.end}.`,
      ask('Запланировать тренировку', `Запланируй тренировку ${date} с ${window.start} до ${end}`))
  }, true)
  check('payment_soon', 'Ближайшие платежи', ['finance'], () => {
    const payment = finance?.payment
    if (!payment && !facts.has('finance.payments')) return skipped('В разделе «Финансы» нет данных о предстоящих платежах.')
    if (payment) {
      const days = daysBetween(date, payment.date)
      if (days >= 0 && days <= paymentLeadDays) return paymentSuggestion(payment, 'Приближается платёж')
    }
    return clear(`Платежей в ближайшие ${paymentLeadDays} дня нет.`)
  })
  check('spending_pace', 'Темп расходов', ['finance'], () => {
    const spending = finance?.spending
    if (!spending || spending.previousExpense <= 0) return skipped('Недостаточно данных за прошлый месяц.')
    const before = BigInt(spending.previousExpense), after = BigInt(spending.expense)
    if (after * 100n <= before * BigInt(100 + spendingGrowthPercent)) {
      return clear(`Расходы в пределах +${spendingGrowthPercent}% к прошлому месяцу.`)
    }
    const percent = ((after - before) * 100n + before / 2n) / before
    const sources = facts.has('finance.comparableExpense')
      ? ['finance.comparableExpense', 'finance.comparablePreviousExpense']
      : ['finance.expense', 'finance.previousExpense']
    return triggered('warning', sources, 'Расходы растут',
      `Расходы выросли на ${percent.toLocaleString('ru-RU')}% к сопоставимому периоду прошлого месяца.`,
      ask('Разобрать расходы', `Сравни расходы за ${spending.previousFrom} — ${spending.previousTo} и ${spending.from} — ${spending.to}. Какие категории дали рост?`))
  })
  if (includeDuplicateReview) check('duplicate_expenses', 'Возможные дубли расходов', ['finance'], () => {
    const duplicate = finance?.duplicate
    if (duplicate === undefined) return skipped('Нет данных для сверки записей.')
    if (!duplicate) return clear('За последние 7 дней совпадений не найдено.')
    return triggered('warning', ['finance.duplicate'], 'Возможный дубль расходов',
      `В учёте совпали ${duplicate.count} записи за ${duplicate.filter.from} по сумме, счёту и описанию. Сверьте операции.`,
      { kind: 'review_finance', label: 'Сверить операции', evidence: duplicate })
  }, true)
  check('weather_outfit', 'Одежда по погоде', ['wardrobe', 'planning'], () => {
    const weather = wardrobe?.weather
    if (!weather) return skipped('В разделе «Гардероб» нет прогноза на сегодня.')
    if (!weather.rain && !weather.snow && weather.tMin > cold && weather.tMax < hot) return clear('Погода без осадков и экстремальных температур.')
    const hasOutfit = wardrobe.outfit
    if (hasOutfit && planning?.timed === 0) return clear('Образ на сегодня уже выбран.')
    if (hasOutfit !== false && !planning?.timed) return skipped('Недостаточно данных об образе и встречах на сегодня.')
    return triggered('suggestion', ['wardrobe.weather', hasOutfit === false ? 'wardrobe.outfit' : 'planning.timed', 'planning.date'],
      'Подберите одежду по погоде', `Прогноз ${weather.tMin}…${weather.tMax} °C${weather.rain || weather.snow ? ', ожидаются осадки' : ''}. ${hasOutfit !== false ? 'В календаре остались незавершённые встречи.' : 'Образ ещё не выбран.'}`,
      ask('Подобрать образ', 'Подбери образ на сегодня с учётом погоды и встреч'))
  }, true)
  check('event_preparation', 'Время на подготовку', ['planning'], () => {
    const suggestion = planning?.calendarSuggestions?.find(item => item.target.kind === 'event_preparation')
    if (!suggestion) return clear('Для ближайших встреч нет подходящего предложения.')
    const { title, ...block } = suggestion
    return triggered('suggestion', ['planning.block.event_preparation'], 'Есть время подготовиться к встрече',
      `«${title}» · ${blockTime(block.start, block.end, zone)}.`, { kind: 'calendar_draft', label: 'Запланировать подготовку', block })
  }, true)
  check('overdue_payment', 'Просроченные платежи', ['finance'], () => {
    if (finance?.overduePayment) return paymentSuggestion(finance.overduePayment, 'Проверьте просроченный платёж')
    return facts.has('finance.payments') ? clear('Просроченных платежей нет.') : skipped('Список платежей недоступен.')
  }, true)
  return { insights: insights.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]), checks }
}

function blockTime(start: string, end: string, zone: string) {
  const from = new Date(start), to = new Date(end)
  return localDate(from, zone) + ' · ' + localTime(from, zone) + '–' + localTime(to, zone)
}

export function deriveInsights(observations: Observation[], profileId: string, date: string, now: Date, zone = 'Europe/Moscow'): Insight[] {
  return evaluateRules(observations, profileId, date, now, zone).insights
}
