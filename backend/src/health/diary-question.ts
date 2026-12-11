import type { HealthState } from '../../../shared/health.js'
import { daySummary, shiftDate } from '../../../shared/health-math.mjs'
import { isDateKey } from '../planning/time.js'
import { progressExplanation } from './progress.js'

const dayPattern = /^(?:(?:покажи )?(?:мой )?дневник|как я себя чувствую|сколько (?:калорий|ккал|белка|белков|жиров|углеводов|тренировок)(?: я (?:записал[аи]?|съел[аи]?|сделал[аи]?))?)(?: (?:за )?(сегодня|вчера|позавчера|\d{4}-\d{2}-\d{2}))?$/u
const progressPattern = /^(?:(?:покажи|объясни) (?:мой )?|какой (?:у меня )?)?прогресс(?: за (неделю|7 дней|30 дней|90 дней))?$/u
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

/** Only unambiguous reads of existing diary facts can bypass the sports model. */
export function diaryQuestion(message: string) {
  const text = message.trim().toLowerCase().replace(/[.?!]+$/u, '').replace(/\s+/gu, ' ')
  const day = dayPattern.exec(text)
  if (day && (!day[1] || !/^\d/u.test(day[1]) || isDateKey(day[1]))) return { kind: 'day' as const, date: day[1] }
  const progress = progressPattern.exec(text)
  if (progress) return { kind: 'progress' as const, days: progress[1] === '90 дней' ? 90 as const : progress[1] === '30 дней' ? 30 as const : 7 as const }
}

export function dayText(state: HealthState, date: string) {
  const day = daySummary(state, date)
  const totals = day.meals.length
    ? `ккал: ${number.format(day.nutrition.calories)}, г белков: ${number.format(day.nutrition.protein)}, г жиров: ${number.format(day.nutrition.fat)}, г углеводов: ${number.format(day.nutrition.carbs)}`
    : 'нет записей питания'
  return `${day.date}. Тренировок: ${day.workouts.length}, приёмов пищи: ${day.meals.length}. ${totals}. Самочувствие: ${day.wellbeing?.score ?? 'нет отметки'}.`
}

export function diaryAnswer(state: HealthState, question: NonNullable<ReturnType<typeof diaryQuestion>>, today: string) {
  if (question.kind === 'day') {
    const date = question.date === 'позавчера' ? shiftDate(today, -2)
      : question.date === 'вчера' ? shiftDate(today, -1)
      : question.date && isDateKey(question.date) ? question.date : today
    return dayText(state, date)
  }
  const { insights, warnings } = progressExplanation(state, { operation: 'explain-progress', to: today, days: question.days })
  return [...insights.map(item => item.text), ...warnings].join('\n')
}
