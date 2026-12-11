import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Delivery, Draft, Payment, PaymentInput } from '../../../shared/finance.js'
import type { PlanningTask } from '../../../shared/planning.js'
import { taskInputSchema } from '../planning/schema.js'
import type { PlanningService } from '../planning/service.js'
import { atLocalTime, localDate, localTime } from '../planning/time.js'
import { TelegramError } from '../telegram/bot.js'
import { formatMoney } from './money.js'
import { dateSchema, FinanceError, moneySchema, moscowToday, paymentOccurrence, profileSchema } from './schema.js'
import type { FinanceService } from './service.js'
import type { FinanceStore } from './store.js'
import { TelegramApiError } from './telegram.js'

const timeZone = 'Europe/Moscow'
const identifier = z.string().min(1).max(100).nullable().optional()
export const paymentInputSchema = z.object({
  title: z.string().trim().min(1, 'Укажите название платежа').max(180),
  amount: moneySchema.nullable().default(null),
  dueDate: dateSchema,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время в формате ЧЧ:ММ').default('09:00'),
  rrule: z.string().trim().max(300).nullable().default(null),
  accountId: identifier,
  categoryId: identifier,
}).strict()

const marker = (id: string) => `[finance-payment:${id}]`
const ownsTask = (task: PlanningTask, id: string) => task.notes.split('\n').includes(marker(id))
function scheduledAt(task: PlanningTask, payment: Payment) {
  if (!task.due) return null
  return task.dueHasTime ? new Date(task.due) : atLocalTime(task.due, payment.time, timeZone)
}
function taskOccurrence(task: PlanningTask, payment: Payment) {
  const due = scheduledAt(task, payment)
  return due && paymentOccurrence({ dueDate: localDate(due, timeZone), time: localTime(due, timeZone) })
}
function stillUnpaid(payment: Payment, occurrence: string) {
  return payment.status === 'active' && paymentOccurrence(payment) === occurrence && payment.recordedOccurrence?.key !== occurrence
}
function firstPaymentTask(tasks: PlanningTask[], payment: Payment) {
  const byOccurrence = (a: PlanningTask, b: PlanningTask) =>
    (taskOccurrence(a, payment) ?? '').localeCompare(taskOccurrence(b, payment) ?? '')
  return tasks.filter(task => task.status === 'open').sort(byOccurrence)[0] ?? tasks.toSorted(byOccurrence).at(-1)
}

/** Financial obligations reuse planning tasks, while money is recorded only through an explicit draft confirmation. */
export class PaymentService {
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private readonly now: () => Date

  constructor(
    private readonly store: FinanceStore,
    private readonly finance: FinanceService,
    private readonly planning?: PlanningService,
    private readonly options: { now?: () => Date; send?: (chatId: string, text: string) => Promise<unknown>; onError?: (message: string) => void } = {},
  ) {
    this.now = options.now ?? (() => new Date())
    if (planning) {
      finance.syncPayment = (profileId, id) => this.syncOne(profileId, id)
      finance.calendarPaymentOccurrence = (profileId, payment) => {
        const tasks = planning.store.tasks(profileId).filter(task => ownsTask(task, payment.id))
        const task = firstPaymentTask(tasks, payment)
        return task ? taskOccurrence(task, payment) : null
      }
    }
  }

  async list(profileId: string): Promise<Payment[]> {
    const payments = await this.store.readPayments(profileSchema.parse(profileId))
    return payments.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.time.localeCompare(b.time) || a.createdAt.localeCompare(b.createdAt))
  }

  async create(profileId: string, raw: unknown): Promise<Payment> {
    profileSchema.parse(profileId)
    if (!this.planning) throw new FinanceError('Модуль планирования недоступен: напоминание не создано', 503)
    const input: PaymentInput = paymentInputSchema.parse(raw)
    // Reuse the calendar's actual rule validation before persisting anything.
    const validatedTask = this.taskInput(input, '')
    input.rrule = validatedTask.rrule
    const id = randomUUID(), at = this.now().toISOString()
    const payment: Payment = { ...input, id, planningTaskId: `fin-payment:${id}`, status: 'active', syncStatus: 'pending', createdAt: at, updatedAt: at }
    await this.store.transact(profileId, (data) => {
      if (input.accountId && !data.accounts.some((account) => account.id === input.accountId && !account.archived)) throw new FinanceError('Счёт не найден или архивирован', 404)
      if (input.categoryId && !data.categories.some((category) => category.id === input.categoryId && category.kind === 'expense')) throw new FinanceError('Категория расходов не найдена', 404)
      data.payments.push(payment)
    })
    await this.syncOne(profileId, payment.id)
    return this.get(profileId, id)
  }

  async cancel(profileId: string, id: string): Promise<Payment> {
    profileSchema.parse(profileId)
    await this.store.transact(profileId, (data) => {
      const payment = data.payments.find((item) => item.id === id)
      if (!payment) throw new FinanceError('Платёж не найден', 404)
      payment.status = 'cancelled'; payment.syncStatus = 'pending'; payment.updatedAt = this.now().toISOString()
    })
    await this.syncOne(profileId, id)
    return this.get(profileId, id)
  }

  async draft(profileId: string, id: string, expectedOccurrence?: string): Promise<Draft> {
    const payment = await this.get(profileSchema.parse(profileId), id)
    if (payment.status !== 'active') throw new FinanceError('Напоминание о платеже отменено', 409)
    const occurrence = this.finance.calendarPaymentOccurrence?.(profileId, payment) ?? paymentOccurrence(payment)
    const copied = { method: 'rule' as const, note: `Из напоминания «${payment.title}»; проверьте фактический платёж` }
    // Today's date represents the prospective actual payment, not its scheduled deadline.
    return this.finance.createDraft(profileId, {
      kind: 'expense', amount: payment.amount, date: moscowToday(this.now()),
      accountId: payment.accountId ?? null, categoryId: payment.categoryId ?? null, description: payment.title,
      provenance: {
        kind: { method: 'rule', note: 'Фактический платёж предлагается записать как расход после подтверждения' },
        date: { method: 'rule', note: 'Сегодня — предполагаемая дата фактической оплаты, не срок напоминания' },
        description: copied,
        ...(payment.amount !== null ? { amount: copied } : {}),
        ...(payment.accountId ? { accountId: copied } : {}),
        ...(payment.categoryId ? { categoryId: copied } : {}),
      },
    }, 'form', { paymentId: id, key: expectedOccurrence ?? occurrence })
  }

  private async get(profileId: string, id: string): Promise<Payment> {
    const payment = (await this.store.read(profileId)).payments.find((item) => item.id === id)
    if (!payment) throw new FinanceError('Платёж не найден', 404)
    return payment
  }

  private taskInput(input: PaymentInput, id: string) {
    const skipsShortMonths = /(?:^|;)FREQ=MONTHLY(?:;|$)/i.test(input.rrule ?? '')
      && (/(?:^|;)BYMONTHDAY=([^;]+)/i.exec(input.rrule ?? '')?.[1].split(',').some((day) => Number(day) > 28) ?? false)
    return taskInputSchema.parse({
      title: `Оплатить: ${input.title}`, project: 'Платежи',
      notes: `${marker(id)}\nФинансовое напоминание. Выполнение задачи не записывает расход. Подтвердите фактический платёж в разделе «Финансы».${skipsShortMonths ? '\nПовторение по числу месяца: месяцы без указанного дня пропускаются.' : ''}`,
      due: atLocalTime(input.dueDate, input.time, timeZone).toISOString(),
      timeZone,
      reminderMinutes: 0, rrule: input.rrule,
    })
  }

  /** Apply committed payments to the calendar. Re-running after a partial failure finds the same completed task. */
  private async syncOne(profileId: string, id: string): Promise<void> {
    const planning = this.planning
    if (!planning) return
    try {
      await this.store.transact(profileId, data => {
        const payment = data.payments.find(item => item.id === id)
        if (!payment) return
        const matching = planning.store.tasks(profileId).filter(task => ownsTask(task, id))
        if (payment.status === 'cancelled') {
          for (const task of matching) planning.store.deleteTask(profileId, task.id)
        } else {
          // A reopened occurrence is standalone if the series already has a later task.
          for (const key of payment.occurrencesToReopen ?? []) {
            const existing = matching.find(task => taskOccurrence(task, payment) === key)
            const hasLaterTask = matching.some(task => (taskOccurrence(task, payment) ?? '') > key)
            const rrule = hasLaterTask ? null : existing?.rrule ?? payment.rrule
            const at = this.now().toISOString()
            const reopened = existing
              ? { ...existing, rrule, status: 'open' as const, completedAt: null, updatedAt: at }
              : { ...this.taskInput({ ...payment, rrule, dueDate: key.slice(0, 10), time: key.slice(11) }, id),
                  id: `fin-payment:${id}:${key}`, source: 'manual' as const, completedAt: null, createdAt: at, updatedAt: at }
            if (!existing && planning.store.task(profileId, reopened.id)) {
              throw new FinanceError('Задача больше не принадлежит финансовому модулю', 409)
            }
            planning.store.saveTask(profileId, reopened)
            if (existing) matching[matching.indexOf(existing)] = reopened
            else matching.push(reopened)
          }
          let task = firstPaymentTask(matching, payment)
          if (!task) {
            const taskId = `fin-payment:${id}`
            if (planning.store.task(profileId, taskId)) throw new FinanceError('Задача больше не принадлежит финансовому модулю', 409)
            const at = this.now().toISOString()
            task = planning.store.saveTask(profileId, {
              ...this.taskInput(payment, id), id: taskId, completedAt: null, source: 'manual', createdAt: at, updatedAt: at,
            })
          }
          // Older reminders may have been stored without a fixed time zone.
          if (task.timeZone !== timeZone) task = planning.store.saveTask(profileId, { ...task, timeZone, updatedAt: this.now().toISOString() })
          const recorded = payment.recordedOccurrence
          const paid = recorded && [task, ...matching].find(candidate =>
            candidate.status === 'open' && taskOccurrence(candidate, payment) === recorded.key)
          if (paid) {
            const { task: completed, next } = planning.completeTask(profileId, paid.id)
            const remaining = matching.filter(candidate => candidate.id !== paid.id)
            task = firstPaymentTask([...remaining, completed, ...(next ? [next] : [])], payment) ?? completed
          }
          payment.planningTaskId = task.id
          const due = scheduledAt(task, payment)
          if (due) {
            payment.dueDate = localDate(due, timeZone)
            payment.time = localTime(due, timeZone)
            const key = paymentOccurrence(payment)
            const draft = data.drafts.find(candidate => candidate.paymentOccurrence?.paymentId === id
              && candidate.paymentOccurrence.key === key && data.operations.some(operation =>
                operation.id === candidate.operationId && operation.kind === 'expense' && operation.status === 'posted'))
            if (draft?.operationId) payment.recordedOccurrence = { key, operationId: draft.operationId }
          }
        }
        delete payment.occurrencesToReopen
        payment.syncStatus = 'synced'
        payment.error = null
      })
    } catch {
      await this.store.transact(profileId, data => {
        const payment = data.payments.find(item => item.id === id)
        if (payment) {
          payment.syncStatus = 'error'
          payment.error = 'Не удалось синхронизировать напоминание с календарём. Повторим автоматически.'
        }
      })
      this.options.onError?.('Не удалось синхронизировать финансовое напоминание')
    }
  }

  async sync(profileId?: string): Promise<void> {
    if (!this.planning) return
    for (const profile of profileId ? [profileSchema.parse(profileId)] : await this.store.profiles()) {
      const payments = (await this.store.read(profile)).payments
      for (const payment of payments) await this.syncOne(profile, payment.id)
    }
  }

  private async claim(profileId: string, paymentId: string, occurrence: string, key: string, at: string): Promise<Delivery | null> {
    return this.store.transact(profileId, (data) => {
      if (!data.payments.some((item) => item.id === paymentId && stillUnpaid(item, occurrence)) || !data.telegram) return null
      let delivery = data.paymentDeliveries.find((item) => item.date === key)
      if (delivery) {
        if (delivery.status === 'sending' && Date.parse(at) - Date.parse(delivery.updatedAt) >= 120_000) {
          delivery.status = 'uncertain'; delivery.error = 'Отправка прервалась; автоматический повтор отключён'; delivery.updatedAt = at
          return null
        }
        if (delivery.status !== 'failed' || delivery.attempts >= 3 || Date.parse(at) - Date.parse(delivery.updatedAt) < 60_000) return null
        delivery.status = 'sending'; delivery.attempts++; delivery.updatedAt = at
      } else {
        delivery = { id: randomUUID(), date: key, status: 'sending', attempts: 1, updatedAt: at }
        data.paymentDeliveries.push(delivery)
      }
      return delivery
    })
  }

  private async finish(profileId: string, id: string, status: 'sent' | 'failed' | 'uncertain', error?: string) {
    await this.store.transact(profileId, (data) => {
      const delivery = data.paymentDeliveries.find((item) => item.id === id)
      if (delivery) Object.assign(delivery, { status, error: error ?? null, updatedAt: this.now().toISOString() })
    })
  }

  async tick(): Promise<void> {
    if (this.busy || !this.planning) return
    this.busy = true
    try {
      await this.sync()
      if (!this.options.send) return
      const now = this.now()
      for (const profileId of await this.store.profiles()) {
        const data = await this.store.read(profileId)
        if (!data.telegram) continue
        for (const payment of data.payments) {
          if (payment.status !== 'active' || payment.syncStatus !== 'synced') continue
          const task = this.planning.store.task(profileId, payment.planningTaskId)
          if (!task || !ownsTask(task, payment.id) || task.status !== 'open' || !task.due) continue
          const due = scheduledAt(task, payment)
          const occurrence = taskOccurrence(task, payment)
          if (!due || !occurrence || !stillUnpaid(payment, occurrence) || due > now) continue
          const key = `${payment.id}:${task.due}`
          const delivery = await this.claim(profileId, payment.id, occurrence, key, now.toISOString())
          if (!delivery) continue
          const latest = await this.store.read(profileId)
          if (!latest.telegram || !latest.payments.some(item => item.id === payment.id && stillUnpaid(item, occurrence))) {
            await this.finish(profileId, delivery.id, 'failed', 'Платёж изменился, оплачен или Telegram отвязан')
            continue
          }
          const overdue = localDate(due, timeZone) < moscowToday(now) ? 'Просроченный платёж' : 'Напоминание о платеже'
          const text = `🔔 ${overdue}: ${payment.title}${payment.amount === null ? '' : ` — ${formatMoney(payment.amount)}`}\nСрок: ${localDate(due, timeZone)} в ${localTime(due, timeZone)} (Москва).\nОтметьте задачу в календаре после выполнения. Расход запишите и подтвердите отдельно в разделе «Финансы».`
          try {
            await this.options.send(latest.telegram.chatId, text)
          } catch (error) {
            const ambiguous = !(error instanceof TelegramApiError || error instanceof TelegramError) || error instanceof TelegramApiError && error.ambiguous
            await this.finish(profileId, delivery.id, ambiguous ? 'uncertain' : 'failed', ambiguous ? 'Telegram мог доставить напоминание; автоматический повтор отключён' : 'Telegram отклонил напоминание')
            continue
          }
          await this.finish(profileId, delivery.id, 'sent')
        }
      }
    } catch { this.options.onError?.('Не удалось проверить финансовые напоминания') }
    finally { this.busy = false }
  }

  start(intervalMs = 30_000): () => void {
    if (!this.timer) {
      this.timer = setInterval(() => void this.tick(), Math.min(Math.max(intervalMs, 1000), 60_000))
      this.timer.unref()
      void this.tick()
    }
    return () => this.stop()
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null }
}
