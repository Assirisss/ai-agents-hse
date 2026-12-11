import type { CalendarBlock, CalendarBlockTarget, CalendarSuggestion, DayBrief, PlanningEvent, TimeSlot } from '../../../shared/planning.js'
import { addDays, localDate } from './time.js'

const minute = 60_000
export const defaultBlockMinutes = 30

export function blockTargetKey(target: CalendarBlockTarget) {
  return target.kind === 'overdue_task'
    ? 'task:' + target.taskId
    : 'event:' + target.eventId + ':' + Date.parse(target.eventStart)
}

export function isPaymentTask(task: { id: string; notes: string }) {
  return task.id.startsWith('fin-payment:') || /^\[finance-payment:[^\]\r\n]+\]$/m.test(task.notes)
}

export function hasUpcomingBlock(events: PlanningEvent[], target: CalendarBlockTarget, now: Date) {
  const key = blockTargetKey(target)
  return events.some(event => !event.cancelled && (target.kind === 'event_preparation' || Date.parse(event.end) > now.getTime())
    && event.calendarBlockFor && blockTargetKey(event.calendarBlockFor) === key)
}

function slotBounds(slot: TimeSlot): [number, number] {
  return [Date.parse(slot.start), Date.parse(slot.end)]
}

function blockIn(start: number, end: number, duration: number, latest = false) {
  // Match the minute precision of the calendar form.
  const left = Math.ceil(start / minute) * minute, right = Math.floor(end / minute) * minute
  const length = duration * minute
  if (right - left < length) return undefined
  const from = latest ? right - length : left
  return { start: new Date(from).toISOString(), end: new Date(from + length).toISOString() }
}

export function calendarSuggestions(today: DayBrief, tomorrow: DayBrief, events: PlanningEvent[], now: Date) {
  const slots = [...today.freeSlots, ...tomorrow.freeSlots]
  const earliest = now.getTime() + 5 * minute
  const ownBlocks = new Set(events.filter(event => event.calendarBlockFor).map(event => event.id))
  const upcoming = new Map([...today.events, ...tomorrow.events].map(event => [event.eventId + '/' + event.start, event]))
  const suggestions: CalendarSuggestion[] = []

  for (const event of upcoming.values()) {
    const start = Date.parse(event.start)
    if (start <= now.getTime() || ownBlocks.has(event.eventId)) continue
    const target = { kind: 'event_preparation', eventId: event.eventId, eventStart: event.start } as const
    if (hasUpcomingBlock(events, target, now)) continue
    let slot: ReturnType<typeof blockIn>
    for (const window of slots.toReversed()) {
      const [from, to] = slotBounds(window)
      slot = blockIn(Math.max(from, earliest), Math.min(to, start), defaultBlockMinutes, true)
      if (slot) break
    }
    if (slot) {
      suggestions.push({ target, title: event.title, ...slot })
      break
    }
  }

  const prep = suggestions[0]
  for (const task of today.overdue) {
    const target = { kind: 'overdue_task', taskId: task.id } as const
    if (isPaymentTask(task) || hasUpcomingBlock(events, target, now)) continue
    const duration = task.durationMinutes ?? defaultBlockMinutes
    for (const window of slots) {
      const [start, to] = slotBounds(window)
      const from = Math.max(start, earliest)
      const before = prep ? Math.min(to, Date.parse(prep.start)) : to
      const after = prep ? Math.max(from, Date.parse(prep.end)) : to
      const slot = blockIn(from, before, duration) ?? blockIn(after, to, duration)
      if (slot) return [...suggestions, { target, title: task.title, ...slot }]
    }
  }
  return suggestions
}

export function fitsCalendarBlock(block: CalendarBlock, brief: DayBrief, now: Date) {
  const from = Date.parse(block.start), to = Date.parse(block.end)
  const today = localDate(now, brief.timeZone)
  return brief.date >= today && brief.date <= addDays(today, 1)
    && from >= now.getTime() && to - from >= 5 * minute
    && brief.freeSlots.some(slot => from >= Date.parse(slot.start) && to <= Date.parse(slot.end))
}
