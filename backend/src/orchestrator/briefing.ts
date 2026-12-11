import type { Briefing, OrchestratorDomain } from '../../../shared/orchestrator.js'
import { briefingDetails } from '../../../shared/orchestrator-display.mjs'
import { isTimeZone, localDate, localTime, wallTime } from '../planning/time.js'
import { OrchestratorError } from './schema.js'
import { evaluateRules } from './insights.js'
import { readSection, type SignalServices } from './signals.js'
import type { OrchestratorStore } from './store.js'

function greeting(hour: number) {
  if (hour < 5) return 'Доброй ночи'
  if (hour < 12) return 'Доброе утро'
  if (hour < 18) return 'Добрый день'
  return 'Добрый вечер'
}
function oneLine(text: string) {
  return text.replace(/[\r\n]+/g, ' ').trim()
}
function render(day: Omit<Briefing, 'text'>) {
  const lines = [day.greeting + '! · ' + day.date]
  for (const section of day.sections) {
    const headline = section.status === 'unavailable' || section.status === 'error'
      ? 'недоступно' + (section.note ? ' (' + oneLine(section.note) + ')' : '')
      : oneLine(section.headline).slice(0, 220)
    const details = briefingDetails(section).map(fact => oneLine(fact.label + ': ' + fact.value.slice(0, 160)))
    lines.push(section.title + ': ' + headline + (details.length ? ' ' + details.join(' · ') : ''))
  }
  if (!day.sections.length) lines.push('Разделы для сводки не выбраны.')
  if (day.insights.length) lines.push('')
  for (const insight of day.insights.slice(0, 3)) lines.push('• ' + oneLine(insight.title + ' — ' + insight.detail))
  return lines.join('\n')
}

export class BriefingService {
  private readonly cache = new Map<string, { at: number; value: Promise<Briefing> }>()
  constructor(readonly store: OrchestratorStore, protected services: SignalServices, readonly now = () => new Date()) {}
  timeZone(profile: string) {
    try {
      const zone = this.services.planning?.store.settings(profile).timeZone
      if (zone && isTimeZone(zone)) return zone
    } catch { /* A broken planning store must not hide the other sections. */ }
    return 'Europe/Moscow'
  }
  invalidate(profile: string) {
    for (const key of this.cache.keys()) if (JSON.parse(key)[0] === profile) this.cache.delete(key)
  }
  async recordFeedback(profile: string, id: string, fingerprint: string, action: 'dismiss' | 'snooze') {
    const day = await this.selectedBriefing(profile, this.store.settings(profile).domains)
    if (!day.insights.some(insight => insight.id === id && insight.fingerprint === fingerprint)) {
      throw new OrchestratorError('Подсказка изменилась. Обновите сводку.', 409)
    }
    const now = this.now().getTime(), existing = this.store.feedback(profile, id, fingerprint, now)
    if (!existing || Boolean(existing.dismissed) !== (action === 'dismiss')) {
      this.store.saveFeedback(profile, id, fingerprint, action === 'snooze' ? now + 7200000 : null)
    }
    return { saved: true }
  }
  private visible(day: Briefing) {
    const hidden = new Map<string, string>()
    const now = this.now().getTime()
    for (const insight of day.insights) {
      const state = this.store.feedback(day.profileId, insight.id, insight.fingerprint, now)
      if (state) hidden.set(insight.rule, state.dismissed ? 'Скрыто на сегодня.' : 'Скрыто до ' + localTime(new Date(Number(state.snoozedUntil)), day.timeZone) + '.')
    }
    if (!hidden.size) return day
    const result = { ...day, insights: day.insights.filter(item => !hidden.has(item.rule)),
      checks: day.checks.map(check => hidden.has(check.rule) ? { ...check, status: 'hidden' as const, detail: hidden.get(check.rule)! } : check) }
    return { ...result, text: render(result) }
  }
  briefing(profile: string, date?: string, fresh = false) {
    if (fresh) this.invalidate(profile)
    return this.selectedBriefing(profile, this.store.settings(profile).domains, date).then(day => this.visible(day))
  }
  telegramBriefing(profile: string, date?: string) {
    return this.selectedBriefing(profile, this.store.settings(profile).telegramDomains, date, false).then(day => this.visible(day))
  }
  private selectedBriefing(profile: string, domains: OrchestratorDomain[], requested?: string, includeDuplicateReview = true) {
    const now = this.now(), zone = this.timeZone(profile), date = requested ?? localDate(now, zone)
    const key = JSON.stringify([profile, date, zone, domains, includeDuplicateReview])
    const cached = this.cache.get(key)
    if (cached && now.getTime() >= cached.at && now.getTime() - cached.at < 60_000) return cached.value
    const value = Promise.all(domains.map(domain => readSection(domain, this.services, { profile, date, now, zone, includeDuplicateReview }))).then(rows => {
      const result = { profileId: profile, date, timeZone: zone, generatedAt: now.toISOString(), greeting: greeting(wallTime(now, zone).hour),
        sections: rows.map(row => row.snapshot), ...evaluateRules(rows, profile, date, now, zone, includeDuplicateReview) }
      return { ...result, text: render(result) }
    })
    this.cache.delete(key)
    if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(key, { at: now.getTime(), value })
    return value
  }
}
