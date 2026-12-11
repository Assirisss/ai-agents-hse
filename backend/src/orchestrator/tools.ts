import type { FinanceEvidence } from '../../../shared/finance.js'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Briefing, OrchestratorAskRequest, OrchestratorDomain, ModelUsage, PendingDraft } from '../../../shared/orchestrator.js'
import type { FinanceChatService } from '../finance/chat.js'
import { FinanceError } from '../finance/schema.js'
import type { WardrobeAgentService } from '../wardrobe/agent.js'
import type { WardrobeProduct } from '../../../shared/wardrobe-agent.js'
import { requestFields, questionSchema } from '../research/schema.js'
import { messageSchema, OrchestratorError } from './schema.js'
import { emptyUsage } from '../llm/usage.js'
import { addDays, isDateKey } from '../planning/time.js'
import { draftIntent, publicLookup } from './router.js'
import { titles, type SignalServices } from './signals.js'
import type { OrchestratorStore } from './store.js'

const message = z.strictObject({ message: messageSchema })
const schemas = {
  get_briefing: z.strictObject({}),
  ask_planning: message.extend({ intent: z.enum(['read', 'propose']).optional() }), ask_finance: message, ask_wardrobe: message,
  ask_health: z.strictObject({ operation: z.enum(['explain-progress', 'suggest-workout']), text: messageSchema.optional(),
    minutes: z.number().int().min(5).max(180).optional(), location: z.enum(['gym', 'home', 'outdoors', 'other']).optional() }),
  research: z.strictObject({ question: questionSchema, sources: requestFields.shape.sources.unwrap().optional() }),
  finish: z.strictObject({ answer: z.string().trim().min(1).max(6000) }),
}
export type ToolName = keyof typeof schemas
export const domainTool = { planning: 'ask_planning', finance: 'ask_finance', health: 'ask_health', wardrobe: 'ask_wardrobe', research: 'research' } as const
export const toolDomain = (name: ToolName) => (Object.keys(domainTool) as OrchestratorDomain[]).find(domain => domainTool[domain] === name)
const descriptions: Record<ToolName, string> = {
  get_briefing: 'Прочитать факты дня и подсказки по выбранным разделам.',
  ask_planning: 'Спросить про календарь, свободное время или предложить черновик задачи или события.',
  ask_finance: 'Спросить про платежи и расходы или предложить черновик операции.',
  ask_health: 'Объяснить прогресс дневника за неделю или предложить тренировку.',
  ask_wardrobe: 'Попросить стилиста подобрать вещи из каталога.',
  research: 'Найти сведения по вопросу в выбранных источниках.',
  finish: 'Вернуть пользователю ответ на русском с указанием разделов и места подтверждения черновиков.',
}
export const definitions = (Object.keys(schemas) as ToolName[]).map(name => ({ name, description: descriptions[name], parameters: z.toJSONSchema(schemas[name]) }))
export const parseAnswer = (raw: unknown) => schemas.finish.parse(raw).answer
export function rulesArguments(domain: OrchestratorDomain, text: string) {
  if (domain === 'research') return { question: text.slice(0, 500), ...(publicLookup(text) && { sources: ['web', 'papers'] }) }
  if (domain === 'planning') return { message: text, intent: draftIntent(text, domain) }
  if (domain === 'health') {
    if (!/(?:предлож|подбер|подоб|подбир|состав|порекомендуй|хочу|suggest|plan).*?(?:трениров|workout)/iu.test(text)) return { operation: 'explain-progress', text }
    const stated = /(\d{1,3})\s*(?:мин|min)/iu.exec(text)
    const minutes = stated ? Number(stated[1]) : /полчаса/iu.test(text) ? 30 : undefined
    const location = /в зале|спортзал|gym/iu.test(text) ? 'gym' : /улиц|outdoor/iu.test(text) ? 'outdoors' : undefined
    return { operation: 'suggest-workout', text, minutes, location }
  }
  return { message: text }
}
export interface AgentServices extends SignalServices {
  financeChat?: Pick<FinanceChatService, 'create' | 'get' | 'send' | 'pendingDraft'>
  stylist?: Pick<WardrobeAgentService, 'chat'>
}
export type ToolContext = { original: string; conversationId?: string; profile: string; date: string; signal: AbortSignal; history: OrchestratorAskRequest['history'];
  briefing: () => Promise<Briefing>; store: OrchestratorStore; services: AgentServices }
/** The user explicitly asks for something outside the closet: web trends, shopping, product photos. */
export const wantsTrends = (text: string) =>
  /тренд|модн|в интернете|из интернета|в сети|магазин|купить|куплю|покупк|товар|ссылк|фото|картинк|wildberries|ozon|lamoda|маркетплейс/iu.test(text)

function price(item: WardrobeProduct) {
  if (item.draft.priceMinor !== null) return new Intl.NumberFormat('ru-RU', { style: 'currency', currency: item.draft.currency, maximumFractionDigits: 0 }).format(item.draft.priceMinor / 100)
  return item.offer ? item.offer.amount + ' ' + item.offer.currency : ''
}

export type ToolResult = { outcome?: 'ok' | 'limited' | 'error'; reason?: string; usage?: ModelUsage; financeEvidence?: FinanceEvidence[]; stylistRequest?: string; stylistProducts?: WardrobeProduct[]; text: string; draft?: PendingDraft; data?: unknown; privateResearch?: boolean }
function required<T>(service: T | undefined, domain: OrchestratorDomain): T {
  if (!service) throw new OrchestratorError('Раздел «' + titles[domain] + '» не подключён.', 503)
  return service
}
function wardrobeSnapshot(store: NonNullable<AgentServices['wardrobeStore']>) {
  const garments = store.garments(), outfits = store.outfits(), wears = store.wears(), wishlist = store.wishlist()
  const validId = (id: string) => id.length > 0 && id.length <= 100
  return {
    garments: garments.filter(g => validId(g.id)).slice(0, 500).map(({ id, name, category, color, season, brand, notes, updatedAt }) =>
      ({ id, name, category, color, season, brand, notes, updatedAt: new Date(updatedAt).toISOString() })),
    outfits: outfits.filter(o => validId(o.id) && o.layers.every(l => validId(l.garmentId))).slice(0, 250).map(({ id, name, notes, layers, updatedAt }) =>
      ({ id, name, notes, garmentIds: layers.map(l => l.garmentId), updatedAt: new Date(updatedAt).toISOString() })),
    wears: wears.filter(w => validId(w.outfitId) && w.garments.length && w.garments.every(g => validId(g.id))).slice(0, 2000)
      .map(({ date, outfitId, garments }) => ({ date, outfitId, garmentIds: [...new Set(garments.map(g => g.id))] })),
    wishlist: wishlist.filter(w => validId(w.id)).slice(0, 250).map(({ id, name, category, priceMinor, currency, priority, url, notes, status }) =>
      ({ id, name, category, priceMinor, currency, priority, url, notes, status })),
    totals: { garments: garments.length, outfits: outfits.length, wears: wears.length, wishlist: wishlist.length },
  }
}
export async function executeTool(name: Exclude<ToolName, 'finish'>, raw: unknown, context: ToolContext): Promise<ToolResult> {
  const { profile, services, signal, history, date, store } = context
  signal.throwIfAborted()
  switch (name) {
    case 'get_briefing': {
      schemas[name].parse(raw)
      const day = await context.briefing()
      return { usage: emptyUsage(), text: day.text, data: { date: day.date, sections: day.sections, insights: day.insights } }
    }
    case 'ask_planning': {
      const { message, intent } = schemas[name].parse(raw)
      const allowed = draftIntent(context.original, 'planning')
      const planningMessage = allowed === 'read' && (intent === 'propose' || draftIntent(message, 'planning') === 'propose') ? context.original : message
      const reply = await required(services.planning, 'planning').ask(profile, { message: planningMessage, history }, {
        signal, intent: allowed === 'read' ? 'read' : intent ?? allowed,
      })
      const draft = reply.draft
      const draftNotes = reply.draft?.notes ?? []
      const problem = draftNotes.find(note => note.startsWith('Модель недоступна'))
      const incomplete = draft?.items.some(item => item.missing.length)
      const outcome = reply.outcome ?? (problem || incomplete ? 'limited' : 'ok')
      const reason = problem || (incomplete ? 'Часть полей черновика требует уточнения.' : undefined)
      const usage = reply.modelCalls != null ? { modelCalls: reply.modelCalls, promptTokens: null, completionTokens: null, costUsd: null }
        : !reply.model && !draftNotes.some(note => note.startsWith('Модель вызвана')) ? emptyUsage() : undefined
      return { text: reply.answer, outcome, reason, usage, privateResearch: reply.steps.some(step => step.tool === 'research'), draft: draft ? { domain: 'planning', id: draft.id, title: draft.items.map(item => item.title).join(', ') || draft.text, confirmIn: titles.planning } : undefined }
    }
    case 'ask_finance': {
      const { message } = schemas[name].parse(raw), chat = required(services.financeChat, 'finance')
      const id = store.conversationId(profile, undefined, context.conversationId)
      let conversation
      try { conversation = await chat.get(profile, id) }
      catch (error) {
        if (!(error instanceof FinanceError && error.statusCode === 404)) throw error
        signal.throwIfAborted()
        conversation = await chat.create(profile, id)
      }
      if (conversation.messages.length >= 200) {
        signal.throwIfAborted()
        conversation = await chat.create(profile, store.conversationId(profile, id, context.conversationId))
      }
      signal.throwIfAborted()
      const usage = emptyUsage()
      const result = await chat.send(profile, conversation.id, { turnId: randomUUID(), expectedRevision: conversation.revision, text: message }, { signal, usage, readOnly: draftIntent(context.original, 'finance') === 'read' })
      const reply = result.conversation.messages.find(item => item.id === result.messageId)?.reply
      if (!reply) throw new OrchestratorError('Финансовый ассистент не вернул ответ.', 502)
      const draft = reply.draft
      const privateResearch = reply.steps.some(s => s.tool === 'research')
      return { text: reply.text, financeEvidence: reply.evidence, usage: privateResearch ? undefined : usage, privateResearch, outcome: reply.outcome ?? (reply.steps.some(s => s.status === 'error') ? 'limited' : 'ok'), draft: draft?.status === 'pending' ? { domain: 'finance', id: draft.id, title: draft.description || 'Черновик операции', confirmIn: 'Финансы → Черновики и чеки' } : undefined }
    }
    case 'ask_health': {
      const args = schemas[name].parse(raw)
      const question = args.text || context.original
      const explicitDate = question.match(/\d{4}-\d{2}-\d{2}/u)?.[0]
      const day = explicitDate && isDateKey(explicitDate) ? explicitDate : /позавчера/iu.test(question) ? addDays(date, -2)
        : /вчера/iu.test(question) ? addDays(date, -1) : /сегодня/iu.test(question) ? date : undefined
      const result = await required(services.health, 'health').assist(profile, args.operation, args.operation === 'explain-progress' ? { text: question, to: day ?? date, days: day ? 1 : 7 } :
        { text: args.text || 'Предложи тренировку', date, location: args.location || 'home', minutes: args.minutes ?? 45, equipment: 'Без оборудования', experience: 'beginner' }, signal)
      if (result.status === 'unavailable') throw new OrchestratorError(result.message, 503)
      const details = result.operation === 'explain-progress' ? result.observations.map(item => item.text) :
        'workout' in result ? [result.workout.name, ...result.workout.entries.map(e => [e.name, e.minutes ? e.minutes + ' мин' : '',
          ...e.sets.map(s => [s.reps != null ? s.reps + ' повт.' : '', s.weight != null ? s.weight + ' кг' : ''].filter(Boolean).join(' × '))].filter(Boolean).join(' · '))] : []
      return { usage: { modelCalls: 1, promptTokens: result.promptTokens, completionTokens: result.completionTokens, costUsd: null }, text: [result.message, ...details, ...result.warnings, ...result.questions].filter(Boolean).join('\n') }
    }
    case 'ask_wardrobe': {
      const { message } = schemas[name].parse(raw)
      if (profile !== 'default') throw new OrchestratorError('Каталог гардероба принадлежит профилю default.', 403)
      const stylist = required(services.stylist, 'wardrobe'), catalog = required(services.wardrobeStore, 'wardrobe')
      const day = await context.briefing()
      signal.throwIfAborted()
      const facts = day.sections.flatMap(section => section.facts)
      const next = facts.find(f => f.id === 'planning.next')?.value
      // Web trends and product search are slow and paid: only when the user asks for the internet, trends, shopping or photos.
      const allowTrends = wantsTrends(context.original) || wantsTrends(message)
      const result = await stylist.chat({ message, history: history ?? [], today: date, allowTrends, trendTopic: 'мода и одежда',
        snapshot: wardrobeSnapshot(catalog), dayContext: { weather: facts.find(f => f.id === 'wardrobe.weather')?.value.slice(0, 400),
          events: next ? [{ time: next.slice(0, 5), title: next.slice(8, 168) }] : [] } }, signal)
      const outcome = result.status === 'unavailable' || (result.status === 'limited' && !result.actions.length) ? 'error'
        : result.status === 'limited' ? 'limited' : 'ok'
      const usage = result.metrics && { modelCalls: result.metrics.modelCalls, promptTokens: result.metrics.promptTokens || (result.metrics.modelCalls ? null : 0),
        completionTokens: result.metrics.completionTokens || (result.metrics.modelCalls ? null : 0), costUsd: result.metrics.costUsd }
      const products = result.actions.filter((action): action is WardrobeProduct => action.kind === 'product')
      const others = result.actions.filter(action => action.kind !== 'product')
      return { outcome, usage, stylistRequest: result.actions.length ? context.original : undefined, stylistProducts: products.length ? products : undefined,
        text: [result.text,
          ...products.map(item => [item.draft.name, item.shop, price(item)].filter(Boolean).join(' · ') + ' — ' + item.reason),
          ...others.map(action => action.kind === 'outfit' ? action.name + ' · ' + action.reason : action.reason),
          ...(products.length ? ['Карточки товаров с фото показаны под ответом; в список желаний их добавляют в гардеробе.'] : []),
          ...(others.length ? ['В гардеробе стилист получит запрос и подготовит карточку заново.'] : [])].join('\n') }
    }
    case 'research': {
      const args = schemas[name].parse(raw)
      const result = await required(services.research, 'research').research({ ...args, ...(publicLookup(context.original) && { sources: ['web', 'papers'] }), profileId: profile, caller: 'orchestrator',
        depth: 'quick', remember: false, saveToKnowledge: 'off', allowPrivateToModel: false }, { signal })
      const { modelCalls, promptTokens, completionTokens, modelCostUsd } = result.metrics
      const outcome = result.status === 'failed' ? 'error' : result.status === 'limited' ? 'limited' : 'ok'
      const privateResearch = result.sources.some(source => ['knowledge', 'memory', 'modules', 'graph'].includes(source.kind))
      const reported = result.trace.filter(step => step.tool.startsWith('model_') && step.promptTokens != null && step.completionTokens != null).length
      const usage = { modelCalls, promptTokens: reported === modelCalls ? promptTokens : null,
        completionTokens: reported === modelCalls ? completionTokens : null, costUsd: modelCalls ? modelCostUsd || null : 0 }
      return { outcome, usage, privateResearch, reason: outcome === 'ok' ? undefined : result.gaps.join(' ') || result.stopReason,
        text: [result.answer, ...(outcome !== 'ok' ? result.gaps : []), ...result.sources.filter(s => s.read).slice(0, 5).map(s => s.id + ' · ' + s.title + (s.url ? ' ' + s.url : ''))].join('\n') }
    }
  }
}
