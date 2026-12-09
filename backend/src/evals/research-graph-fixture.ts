import { MemoryFinanceStore } from '../finance/store.js'
import { HealthStore } from '../health/store.js'
import { PlanningStore } from '../planning/store.js'
import { SecretBox } from '../planning/secrets.js'
import { moduleSources } from '../research/connectors/modules.js'
import type { Domain } from '../research/graph/types.js'

export const clock = () => new Date('2026-12-08T09:00:00Z')
export const documents: [string, Domain, string, string][] = [
  ['reserve', 'finance', 'Резерв мастерской', '# Резерв\nТема: Подушка безопасности\nРезерв пополняется после оплаты помещения.'],
  ['bonds', 'finance', 'Облигации мастерской', '# Облигации\nТема: Подушка безопасности\nДоход от облигаций пополняет резерв мастерской.'],
  ['delivery', 'finance', 'Оплата доставки', '# Доставка\nТема: Логистика\nПродавец: Север\nСтоимость перевозки проверяют по накладной.'],
  ['launch', 'planning', 'Регламент запуска', '# Запуск\nПроект: Ёлка\nДо публикации нужно согласовать стенд.'],
  ['sport', 'health', 'Подготовка к старту', '# Аэробная нагрузка\nБег на стадионе чередуется с отдыхом.'],
  ['food', 'health', 'Питание после бега', '# Питание\nТема: Восстановление\nПосле занятия записывается масса порции.'],
  ['consent', 'planning', 'Архив договоров', '# Архив\nСоглашение хранится четыре года.'],
]
export async function demoModules() {
  const planning = new PlanningStore(':memory:', SecretBox.ephemeral(), clock)
  const finance = new MemoryFinanceStore()
  const health = new HealthStore()
  const profile = 'demo'
  const time = clock().toISOString()
  for (const [id, title, project, due, done] of [
    ['stand', 'Согласовать стенд', ' Ёлка ', '2026-11-17', false],
    ['catalog', 'Выпустить каталог', 'елка', '2026-12-20', false],
    ['sample', 'Проверить образец', 'Ёлка', '2026-11-10', true],
    ['tender', 'Сдать смету', 'Восток', '2026-11-18', false],
  ] as const) planning.saveTask(profile, { id, title, project, due, dueHasTime: false, status: done ? 'done' : 'open',
    notes: '', completedAt: done ? time : null, priority: 2, durationMinutes: null, rrule: null, reminderMinutes: null, source: 'manual', createdAt: time, updatedAt: time })
  planning.saveEvent(profile, { id: 'expo', title: 'Выставка', description: '', location: 'Манеж', start: '2026-12-12', end: '2026-12-13',
    allDay: true, timeZone: 'Europe/Moscow', rrule: null, exdates: [], reminderMinutes: null, calendarId: null, source: 'manual', readOnly: false,
    recurrenceOf: null, recurrenceId: null, cancelled: false, createdAt: time, updatedAt: time })
  await finance.transact(profile, data => {
    for (const [id, date, amount, cat, description, status] of [
      ['a', '2026-11-01', 24050, 'food', 'Продавец: Север; Бюджет: Мастерская', 'posted'],
      ['b', '2026-11-30', 31575, 'food', 'Продавец: Север', 'posted'],
      ['c', '2026-10-31', 12500, 'food', 'Продавец: Север', 'posted'],
      ['d', '2026-11-12', 7500, 'transport', 'Проезд', 'posted'],
      ['e', '2026-11-13', 90000, 'food', 'Возврат покупки', 'cancelled'],
    ] as const) data.operations.push({ id, date, amount, categoryId: cat, description, status, kind: 'expense', accountId: 'cash', createdAt: time, updatedAt: time })
  })
  health.ensureProfile(profile)
  const exercise = { id: 'row', name: 'Тяга блока', kind: 'strength' as const, bodyweight: false }
  health.save(profile, 'exercises', exercise)
  for (const [id, date, name] of [['w1', '2026-11-05', 'Северный круг'], ['w2', '2026-11-19', 'Силовая среда'], ['w3', '2026-12-01', 'Зимний круг']]) {
    health.save(profile, 'workouts', { id, date, name, location: 'gym', note: '', entries: [{ id: 'set', exerciseId: exercise.id, exercise, sets: [{ reps: 8, weight: 25 }], minutes: null, distanceKm: null }] })
  }
  health.save(profile, 'wellbeing', { id: 'm1', date: '2026-11-05', score: 4, note: 'После занятия' })
  health.save(profile, 'meals', { id: 'meal', name: 'Каша', kind: 'breakfast', note: '', date: '2026-11-05', items: [], hasPhoto: false, photoVersion: null })
  return { planning, finance, health, modules: moduleSources({ planning, finance, health }), close() { planning.close(); health.close() } }
}

