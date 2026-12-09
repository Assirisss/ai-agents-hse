import type { PlanningStore } from '../planning/store.js'
import { atLocalTime, localDate } from '../planning/time.js'
import { TelegramError } from '../telegram/bot.js'
import type { Briefing } from '../../../shared/orchestrator.js'
import type { BriefingService } from './briefing.js'
import { allowedBriefing } from './telegram.js'
import type { DeliveryKey } from './store.js'

export class OrchestratorScheduler {
  private timer?: NodeJS.Timeout
  private running?: Promise<void>
  constructor(private service: BriefingService, private links: Pick<PlanningStore, 'chats' | 'chatProfile'>,
    private telegram: { readonly active: boolean; send(chatId: string, text: string): Promise<unknown> }, private now = service.now) {}
  start() {
    if (this.timer) return
    const run = () => { void this.tick().catch(() => console.error('Не удалось проверить расписание общей сводки.')) }
    this.timer = setInterval(run, 60_000)
    this.timer.unref()
    run()
  }
  async stop() {
    clearInterval(this.timer)
    this.timer = undefined
    await this.running
  }
  tick(): Promise<void> {
    this.running ??= this.deliver().finally(() => { this.running = undefined })
    return this.running
  }
  private async deliver() {
    const now = this.now(), store = this.service.store
    store.expireClaims(now.getTime())
    if (!this.telegram.active) return
    for (const profile of store.morningProfiles()) {
      const zone = this.service.timeZone(profile), date = localDate(now, zone)
      const elapsed = now.getTime() - atLocalTime(date, store.settings(profile).morningTime, zone).getTime()
      if (elapsed < 0 || elapsed >= 3 * 3600_000) continue
      let briefing: Promise<Briefing> | undefined
      for (const { chatId: chat } of this.links.chats(profile)) {
        const key: DeliveryKey = { profile, chat, date, kind: 'morning' }
        if (!store.claim(key, this.now().getTime())) continue
        try {
          const day = await (briefing ??= this.service.telegramBriefing(profile, date))
          const settings = store.settings(profile)
          if (!settings.telegramMorning || !allowedBriefing(day, settings) || this.links.chatProfile(chat) !== profile) {
            store.finish(key, 'failed', this.now().getTime())
            continue
          }
          await this.telegram.send(chat, day.text)
        } catch (error) {
          // A timeout or lost HTTP response can follow a successful sendMessage.
          const uncertain = !(error instanceof TelegramError) && error instanceof Error &&
            ['TypeError', 'TimeoutError', 'AbortError', 'SyntaxError'].includes(error.name)
          store.finish(key, uncertain ? 'uncertain' : 'failed', this.now().getTime())
          continue
        }
        store.finish(key, 'sent', this.now().getTime())
      }
    }
  }
}
