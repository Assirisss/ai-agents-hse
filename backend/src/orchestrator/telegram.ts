import type { PlanningStore } from '../planning/store.js'
import type { TelegramService } from '../telegram/service.js'
import type { BriefingService } from './briefing.js'
import type { Briefing, OrchestratorSettings } from '../../../shared/orchestrator.js'

// Recheck preferences after the asynchronous reads and immediately before delivery.
export function allowedBriefing(day: Briefing, settings: OrchestratorSettings) {
  return day.sections.every(section => settings.telegramDomains.includes(section.domain))
}
export function registerBriefCommand(telegram: TelegramService, planning: PlanningStore, service: BriefingService) {
  telegram.router.command('brief', 'Общая сводка на сегодня', async context => {
    const profile = planning.chatProfile(context.chatId)
    if (!profile) { await context.reply('Привяжите чат через «Дела и календарь» → «Подключения» → Telegram.'); return }
    const day = await service.telegramBriefing(profile)
    if (planning.chatProfile(context.chatId) !== profile) return
    if (!allowedBriefing(day, service.store.settings(profile))) { await context.reply('Настройки изменились. Запросите /brief ещё раз.'); return }
    await context.reply(day.text)
  })
}
