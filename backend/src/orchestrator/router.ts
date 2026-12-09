import type { OrchestratorDomain } from '../../../shared/orchestrator.js'
import { domains } from './schema.js'

export type Routing = { intent: 'briefing' | 'confirm' | 'ask'; domains: OrchestratorDomain[]; confident: boolean }
const stems: Record<OrchestratorDomain, RegExp> = {
  planning: /календар|расписан|план на|дела на|задач|запланир|распланир|встреч|созвон|дедлайн|свободн.{0,10}(окн|врем)|разгрузить.{0,18}день|напомни|calendar|schedul|meeting|task|deadline|appointment/u,
  finance: /сколько ушло на|финанс|бюджет|расход|доход|плат[её]ж|оплат|потрат|трат[а-я]*|деньг|денег|рубл|баланс|(?<!\p{L})счет|покупк|spend|expens|income|payment|financ|budget|balance/u,
  health: /здоров|трениров|спорт|питани|калори|ккал|рацион|съел|съела|перекус|прием пищи|белк|упражнен|самочувств|прогресс|workout|fitness|health|calorie|nutrition|exercise/u,
  wardrobe: /гардероб|одежд|(?<!\p{L})образ(?:а|у|ом|ы|ов|ами|ах|е)?(?!\p{L})|надеть|наден|одеть|стилист|куртк|пальто|погод|wardrobe|outfit|wear|cloth|weather/u,
  research: /исслед|источник|стат(?:ь[яиюе]|ей)|публикаци|тренд|новост|литератур|документ|research|source|paper|trend|article/u,
}
export function routeMessage(message: string): Routing {
  const text = message.trim().toLowerCase().replaceAll('ё', 'е')
  if (/(?:^|[^\p{L}])(?:подтверди(?:те|ть)?|подтверждаю|примени(?:те|ть)?|сохрани(?:те|ть)?\s+(?:этот\s+)?черновик|да[,\s]+(?:создавай|создай|сохраняй|применяй)|confirm|apply)(?!\p{L})/u.test(text)) {
    return { intent: 'confirm', domains: [], confident: true }
  }
  if (/(?:найди|поищи) (?:мне )?(?:время|окно) для тренировки/u.test(text)) return { intent: 'ask', domains: ['planning'], confident: true }
  if (publicLookup(text)) return { intent: 'ask', domains: ['research'], confident: true }
  const selected = domains.filter(domain => stems[domain].test(text))
  // In these imperative phrases the other domain is the subject of a single action.
  if (/^(?:запланируй|добавь в календарь|schedule) (?:мне )?(?:трениров|(?:a )?workout)/u.test(text) && selected.every(d => d === 'health' || d === 'planning')) {
    return { intent: 'ask', domains: ['planning'], confident: true }
  }
  if (/^подбери образ на сегодня с учетом погоды и встреч[.!?]?$/u.test(text)) return { intent: 'ask', domains: ['wardrobe'], confident: true }
  const brief = /брифинг|briefing|сводк|обзор дня|что у меня (?:на )?сегодня|^(?:доброе )?утро[!.? ]*$|^good morning[!.? ]*$|my day/u.test(text)
  if (brief && !selected.length) return { intent: 'briefing', domains: [], confident: true }
  return { intent: 'ask', domains: selected, confident: selected.length === 1 }
}

export function publicLookup(text: string) {
  if (/не (?:ищи|надо искать|используй)|без (?:внешних источников|интернета)/iu.test(text)) return false
  return /(?:найди|поищи|ищи|найти|покажи|подбери)\s+(?:научные\s+)?статьи|(?:найди|поищи|ищи|проверь|посмотри|найти).*в интернете|search the web/iu.test(text)
}

// Write permission comes from the user's request, never from a model's paraphrase.
export function draftIntent(text: string, domain: 'planning' | 'finance'): 'read' | 'propose' {
  const request = text.trim()
  if (/\?|(?:^|\s)ли(?:\s|$)/iu.test(request)) return 'read'
  const planning = /(?:^|[,;.]\s*|\sи\s)(?:пожалуйста[, ]+)?(?:запланируй|назначь|добавь|создай|напомни|запиши|распланируй|составь план|schedule|create|add)\s/iu
  const calendarEntry = /^(?:сегодня|завтра|послезавтра|\d{4}-\d{2}-\d{2})\s+в\s+\d.*(?:созвон|встреч|трениров)/iu
  const finance = /^(?:\/(?:expense|income|transfer|edit)\s|запиши|добавь|создай|(?:сегодня |вчера )?(?:потратил|купил|получил|оплатил|заплатил|заработал|перев[её]л)|(?:расход|доход)\s+\d|(?:сегодня|вчера),? со сч[её]та|(?:сумма|описание|категория|сч[её]т|дата)[:= ])/iu
  const propose = domain === 'planning' ? planning.test(request) || calendarEntry.test(request) : finance.test(request)
  return propose ? 'propose' : 'read'
}
