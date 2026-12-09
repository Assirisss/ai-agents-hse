import { createHash } from 'node:crypto'
import type { Insight, InsightAction, InsightCheck, OrchestratorDomain } from '../../../shared/orchestrator.js'
import { atLocalTime, daysBetween, localDate, localTime } from '../planning/time.js'
import { titles, type Observation } from './signals.js'

const workoutGapDays = 3
const workoutMinutes = 45
const paymentLeadDays = 3
const spendingGrowthPercent = 25
const cold = 5, hot = 27
const ask = (label: string, prompt: string): InsightAction => ({ kind: 'ask', label, prompt })
const severityRank = { warning: 0, suggestion: 1, info: 2 }

type Result = { status: 'clear' | 'skipped'; detail: string }
  | { status: 'triggered'; insight: Pick<Insight, 'severity' | 'title' | 'detail' | 'basedOn' | 'action'> }

const clear = (detail: string): Result => ({ status: 'clear', detail })
const skipped = (detail: string): Result => ({ status: 'skipped', detail })
function triggered(severity: Insight['severity'], basedOn: string[], title: string, detail: string, action: InsightAction): Result {
  return { status: 'triggered', insight: { severity, basedOn, title, detail, action } }
}

export function evaluateRules(observations: Observation[], profileId: string, date: string, now: Date, zone = 'Europe/Moscow') {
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
    const fingerprint = createHash('sha256').update(JSON.stringify([insight.detail, insight.action, evidence])).digest('hex')
    insights.push({ date, timeZone: zone, fingerprint, id: `${rule}:${profileId}:${date}`, rule, domains, ...insight })
    checks.push({ ...base, status: 'triggered', detail: insight.detail })
  }

  check('overdue_tasks', 'Просроченные задачи', ['planning'], () => {
    if (planning?.overdue === undefined) return skipped('В календаре нет данных о сроках задач.')
    if (!planning.overdue) return clear('Просроченных задач нет.')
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
  check('payment_soon', 'Ближайшие платежи', ['finance', 'planning'], () => {
    const payment = finance?.payment
    if (!payment && !facts.has('finance.payments')) return skipped('В разделе «Финансы» нет данных о предстоящих платежах.')
    if (payment) {
      const days = daysBetween(date, payment.date)
      if (days >= 0 && days <= paymentLeadDays) {
        return triggered('warning', ['finance.payment.' + payment.id, 'planning.date'], 'Приближается платёж',
          `${payment.title} · срок ${payment.date}.`, { kind: 'open', domain: 'finance', label: 'Открыть платежи' })
      }
    }
    return clear(`Платежей в ближайшие ${paymentLeadDays} дня нет.`)
  })
  check('spending_pace', 'Темп расходов', ['finance'], () => {
    if (finance?.previousExpense === undefined || finance.previousExpense <= 0) return skipped('Недостаточно данных за прошлый месяц.')
    if (finance.expense === undefined) return skipped('Нет данных о расходах за текущий месяц.')
    if (BigInt(finance.expense) * 100n <= BigInt(finance.previousExpense) * BigInt(100 + spendingGrowthPercent)) {
      return clear(`Расходы в пределах +${spendingGrowthPercent}% к прошлому месяцу.`)
    }
    return triggered('warning', ['finance.expense', 'finance.previousExpense'], 'Расходы растут',
      `С начала месяца расходы выросли более чем на ${spendingGrowthPercent}% к тем же датам прошлого месяца.`,
      ask('Разобрать расходы', 'Почему расходы в этом месяце выше?'))
  })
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
  return { insights: insights.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]), checks }
}

export function deriveInsights(observations: Observation[], profileId: string, date: string, now: Date, zone = 'Europe/Moscow'): Insight[] {
  return evaluateRules(observations, profileId, date, now, zone).insights
}
