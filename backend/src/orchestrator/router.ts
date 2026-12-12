import type { OrchestratorAskRequest, OrchestratorDomain } from '../../../shared/orchestrator.js'
import { analysisIntent } from '../finance/analysis-intent.js'
import { moscowToday } from '../finance/schema.js'
import { diaryQuestion } from '../health/diary-question.js'
import { dispatch } from '../planning/agent.js'
import { calendarDayPattern, type ParseContext } from '../planning/dateparse.js'
import { addDays } from '../planning/time.js'
import { clothingShopping, shoppingDiscussion } from '../wardrobe/shopping.js'
import { domains } from './schema.js'

export type SectionRequest = { domain: OrchestratorDomain; message: string }
export type Routing = { intent: 'briefing' | 'confirm' | 'ask'; domains: OrchestratorDomain[]; confident: boolean; requests?: SectionRequest[] }
const normalized = (message: string) => message.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/gu, ' ')
const stems: Record<OrchestratorDomain, RegExp> = {
  planning: /календар|расписан|план на|дела на|задач|запланир|распланир|встреч|созвон|дедлайн|свободн.{0,10}(окн|врем)|разгрузить.{0,18}день|напомни|calendar|schedul|meeting|task|deadline|appointment/u,
  finance: /сколько ушло на|финанс|бюджет|расход|доход|плат[её]ж|оплат|потрат|трат[а-я]*|деньг|денег|рубл|баланс|(?<!\p{L})счет|покупк|spend|expens|income|payment|financ|budget|balance/u,
  health: /здоров|трениров|спорт|питани|калори|ккал|рацион|съел|съела|перекус|прием пищи|белк|углевод|жиров|упражнен|самочувств|прогресс|workout|fitness|health|calorie|nutrition|exercise/u,
  wardrobe: /гардероб|одежд|(?<!\p{L})образ(?:а|у|ом|ы|ов|ами|ах|е)?(?!\p{L})|надеть|наден|одеть|стилист|куртк|пальто|погод|wardrobe|outfit|wear|cloth|weather/u,
  research: /исслед|источник|стат(?:ь[яиюе]|ей)|публикаци|тренд|новост|литератур|документ|research|source|paper|trend|article/u,
}
export function routeMessage(message: string, history?: OrchestratorAskRequest['history']): Routing {
  const requests = independentRequests(message)
  if (requests) {
    const selected = domains.filter(domain => requests.some(item => item.domain === domain))
    const calendar = requests.find(request => request.domain === 'planning')
    const research = requests.find(request => request.domain === 'research')
    const confident = requests.length === 2 && calendar !== undefined && draftIntent(calendar.message, 'planning') === 'read' &&
      research !== undefined && localDocumentQuestion(research.message) !== undefined
    return { intent: 'ask', domains: selected, confident, requests }
  }
  return routeSingleMessage(message, history)
}

function routeSingleMessage(message: string, history?: OrchestratorAskRequest['history']): Routing {
  const text = normalized(message)
  if (/(?:^|[^\p{L}])(?:подтверди(?:те|ть)?|подтверждаю|примени(?:те|ть)?|сохрани(?:те|ть)?\s+(?:этот\s+)?черновик|да[,\s]+(?:создавай|создай|сохраняй|применяй)|confirm|apply)(?!\p{L})/u.test(text)) {
    return { intent: 'confirm', domains: [], confident: true }
  }
  if (/(?:найди|поищи) (?:мне )?(?:время|окно) для тренировки/u.test(text)) return { intent: 'ask', domains: ['planning'], confident: true }
  if (/^\/(?:finance|expense|income|transfer|edit|expenses|period|operations|balance|accounts|categories|drafts)(?:@\w+)?(?:\s|$)/u.test(text)) {
    return { intent: 'ask', domains: ['finance'], confident: true }
  }
  if (clothingShopping(message, history) || shoppingDiscussion(message, history)) return { intent: 'ask', domains: ['wardrobe'], confident: true }
  if (publicLookup(text)) return { intent: 'ask', domains: ['research'], confident: true }
  if (localDocumentQuestion(message)) return { intent: 'ask', domains: ['research'], confident: true }
  const selected = domains.filter(domain => stems[domain].test(text))
  // In these imperative phrases the other domain is the subject of a single action.
  if (/^(?:запланируй|добавь в календарь|schedule) (?:мне )?(?:трениров|(?:a )?workout)/u.test(text) && selected.every(d => d === 'health' || d === 'planning')) {
    return { intent: 'ask', domains: ['planning'], confident: true }
  }
  if (/^подбери образ на сегодня с учетом погоды и встреч[.!?]?$/u.test(text)) return { intent: 'ask', domains: ['wardrobe'], confident: true }
  const brief = /брифинг|briefing|сводк|обзор дня|что у меня (?:на )?сегодня|^(?:доброе )?утро[!.? ]*$|^good morning[!.? ]*$|my day/u.test(text)
  if (brief && !selected.length) return { intent: 'briefing', domains: [], confident: true }
  if (!selected.length && diaryQuestion(text)) return { intent: 'ask', domains: ['health'], confident: true }
  return { intent: 'ask', domains: selected, confident: selected.length === 1 }
}

const requestStart = String.raw`(?:покажи|найди|поищи|проверь|перечисли|посчитай|сколько|какие|когда|объясни|запланируй|создай|запиши|добавь|предложи|подбери)(?=\s)`
const clauseStart = new RegExp(`^(?:пожалуйста[, ]+)?${requestStart}`, 'iu')
const clauseSeparator = new RegExp(String.raw`(?:[,\s]+и\s+|[,\s]+а\s+ещ[её]\s+|(?<=[.!?;])\s+)(?=${requestStart})`, 'iu')
const dependent = /с уч[её]том|на основе|исходя из|использу[йя]|в зависимости|по (?:этим|ним)|в (?:эти|те же) окна|на (?:это|то же) время|для (?:этого|них|не[её]го)|сравни|сопоставь|свяжи/iu

function independentRequests(message: string): SectionRequest[] | undefined {
  if (dependent.test(message)) return
  const clauses = message.split(clauseSeparator).map(value => value.trim().replace(/;$/u, ''))
  if (clauses.length < 2 || !clauses.every(clause => clauseStart.test(clause))) return
  const requests: SectionRequest[] = []
  for (const clause of clauses) {
    const route = routeSingleMessage(clause)
    if (route.intent !== 'ask' || route.domains.length !== 1 || requests.some(item => item.domain === route.domains[0])) return
    requests.push({ domain: route.domains[0], message: clause })
  }
  return requests
}

const calendarPeriod = new RegExp(`^(?:${calendarDayPattern}|на (?:этой|следующей) неделе)$`, 'u')
const financePeriod = /^(?:(?:за )?(?:сегодня|вчера|позавчера|\d{4}-\d{2}-\d{2}(?:\s+\d{4}-\d{2}-\d{2})?)|за (?:(?:(?:этот|текущий|прошлый|предыдущий) )?месяц|(?:(?:эту|текущую|прошлую|предыдущую) )?неделю))$/u
const disambiguatedPeriod = (text: string) => normalized(text).replace(/^[аи]\s+/u, '').replace(/[.?!]+$/u, '')
const continuationPeriod = (text: string) => /^(?:а |и |за |на )/u.test(normalized(text)) || /\?$/u.test(text.trim())
const healthEdit = /^(?:(?:давай|лучше|поменяй|сделай|замени|измени|исправь).{0,80}(?:дома|зале|минут|подход|бег|ходьб|грамм)|на \d+ минут|(?:поменяй|исправь|измени) (?:этот )?черновик)/u
const healthDraftRequest = /^(?:запиши|добавь|внеси|предложи|подбери|составь|съел|хочу|давай)|(?:и|затем) (?:предложи|подбери|составь) /u

/** Find the last explicit user topic, crossing only continuations that this router can resolve. */
function previousTopic(history: OrchestratorAskRequest['history']) {
  for (const turn of [...(history ?? [])].reverse()) {
    if (turn.role !== 'user') continue
    const route = routeMessage(turn.content)
    if (route.intent !== 'ask') return
    if (route.domains.length === 1) return { domain: route.domains[0], message: turn.content }
    const period = disambiguatedPeriod(turn.content)
    if (route.domains.length || !(healthEdit.test(normalized(turn.content)) ||
      continuationPeriod(turn.content) && (calendarPeriod.test(period) || financePeriod.test(period)))) return
  }
}

export function readContinuation(message: string, history: OrchestratorAskRequest['history'], context?: ParseContext): SectionRequest | undefined {
  if (!continuationPeriod(message)) return
  const previous = previousTopic(history)
  if (!previous) return
  const period = disambiguatedPeriod(message)
  const { domain, message: prior } = previous
  if (domain === 'planning' && context && draftIntent(prior, domain) === 'read' && calendarPeriod.test(period)) {
    const decision = dispatch(prior, context)
    if (decision.route === 'free_slots') return { domain, message: `Свободные окна ${period} от ${decision.minutes} минут?` }
    if (decision.route === 'day_plan' || decision.route === 'week') return { domain, message: `Покажи план ${period}?` }
  }
  if (domain === 'finance' && context && draftIntent(prior, domain) === 'read' && financePeriod.test(period) &&
    /расход|доход|сколько ушло|трат|потрат|статистик|операци|\/(?:period|expenses)/iu.test(prior)) {
    const analysis = analysisIntent(prior)
    if (analysis && analysis !== 'breakdown') return
    const span = period.startsWith('за ') ? period : 'за ' + period
    if (!analysis) return { domain, message: `А ${span}?` }
    const breakdownSpan = span === 'за неделю' ? 'за эту неделю' : span === 'за месяц' ? 'за этот месяц' :
      /^за (?:сегодня|вчера|позавчера)$/u.test(span)
        ? `за ${addDays(moscowToday(context.now), span === 'за позавчера' ? -2 : span === 'за вчера' ? -1 : 0)}`
        : span
    return { domain, message: `Покажи разбивку расходов по категориям, а теперь ${breakdownSpan}?` }
  }
  if (domain === 'health') {
    const query = diaryQuestion(prior)
    if (query?.kind === 'day' && diaryQuestion(`Дневник ${period}`)) return { domain, message: `Дневник ${period}` }
  }
}

export function continuesHealthDraft(message: string, history: OrchestratorAskRequest['history']) {
  if (!healthEdit.test(normalized(message))) return false
  const previous = previousTopic(history)
  return !history?.length || previous?.domain === 'health' && healthDraftRequest.test(normalized(previous.message))
}

/** Only health messages from the current topic go to the separate sports model. */
export function healthConversation(history: OrchestratorAskRequest['history']) {
  const active: NonNullable<OrchestratorAskRequest['history']> = []
  for (const turn of history ?? []) {
    if (turn.role !== 'user') continue
    const route = routeMessage(turn.content)
    const explicitHealth = route.intent === 'ask' && route.domains.length === 1 && route.domains[0] === 'health'
    const healthContinuation = active.length > 0 &&
      (readContinuation(turn.content, active)?.domain === 'health' || continuesHealthDraft(turn.content, active))
    if (explicitHealth || healthContinuation) active.push(turn)
    else active.length = 0
  }
  return active
}

const sectionQuestions: Record<OrchestratorDomain, RegExp> = {
  planning: /^покажи (?:мои )?дела|^(?:план|что у меня|мои дела|что запланировано)(?:\s|[?!]|$)|^когда (?:я|мы) свобод/iu,
  finance: /^(?:сколько осталось|покажи (?:мои )?(?:операции|счета)|список категорий)(?:\s|[?!]|$)/iu,
  health: /^(?:дневник|как я себя чувствую|покажи (?:мой )?дневник)(?:\s|[?!]|$)/iu,
  wardrobe: /^(?:помоги выбрать|что мне подойдет|покажи (?:мои )?вещи|что есть в шкафу)[.?!]*$/iu,
  research: /^(?:поищи|найди|проверь) (?:по этому вопросу|в моих материалах|в моих заметках)(?:\s|[?!]|$)/iu,
}

export function sectionRequest(message: string, section: OrchestratorDomain): SectionRequest | undefined {
  if (!sectionQuestions[section].test(normalized(message))) return
  if (section === 'finance' && /^сколько осталось(?:[.?!]|$)/iu.test(message)) {
    return { domain: section, message: 'Сколько денег осталось?' }
  }
  return { domain: section, message }
}

export function publicLookup(text: string) {
  if (/не (?:ищи|надо искать|используй)|без (?:внешних источников|интернета)/iu.test(text)) return false
  return /(?:найди|поищи|ищи|найти|покажи|подбери)\s+(?:научные\s+)?статьи|(?:найди|поищи|ищи|проверь|посмотри|найти).*в интернете|search the web/iu.test(text)
}

export function localDocumentQuestion(message: string) {
  if (publicLookup(message)) return undefined
  return /^(?:пожалуйста[, ]+)?(?:найди|поищи|проверь|посмотри)\s+в\s+моих\s+документах(?:\s*[:,]\s*|\s+)(.+)$/isu.exec(message.trim())?.[1].trim() || undefined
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
