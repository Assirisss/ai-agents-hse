/**
 * Opt-in live evaluation of the stylist on multi-turn dialogs.
 * Reads the wardrobe from the running backend (nothing is written) and builds the chat history
 * exactly as the browser does, so follow-ups like «хочу чёрные джинсы тут» are tested as the user sees them.
 * Run: npx tsx src/evals/wardrobe-dialogs.ts [scenario-filter] [--repeat N]
 */
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { ProductResearch } from '../research/products.js'
import { OpenRouterWebSearch } from '../research/connectors/openrouter-search.js'
import { PublicSearch } from '../trends/web.js'
import { TrendResearchService } from '../trends/service.js'
import { WardrobeStore } from '../wardrobe/store.js'
import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import type { WardrobeAgentReply, WardrobeChatMessage, WardrobeChatRequest, WardrobeSnapshot } from '../../../shared/wardrobe-agent.js'
import { WardrobeAgentService } from '../wardrobe/agent.js'
import { OpenRouterPlanner } from '../trends/planner.js'

if (existsSync('.env')) loadEnvFile('.env')
const key = process.env.OPENROUTER_API_KEY?.trim()
if (!key) throw new Error('Нужен OPENROUTER_API_KEY в backend/.env')
const modelName = process.env.WARDROBE_OPENROUTER_MODEL?.trim() || process.env.OPENROUTER_MODEL?.trim() || 'openrouter/free'
const api = process.env.WARDROBE_EVAL_API || 'http://127.0.0.1:8787'

type Garment = { id: string; name: string; category: string; color: string; season: string; brand: string; notes: string; updatedAt: string }
const data = await (await fetch(`${api}/api/wardrobe/data`)).json() as { garments: Garment[]; outfits: { id: string; name: string; notes: string; layers: { garmentId: string }[]; updatedAt: string }[]; wears: { date: string; outfitId: string | null; garments: { id: string }[] }[]; wishlist: WardrobeSnapshot['wishlist'] }
const snapshot: WardrobeSnapshot = {
  garments: data.garments.map(({ id, name, category, color, season, brand, notes, updatedAt }) => ({ id, name, category, color, season, brand, notes, updatedAt })) as WardrobeSnapshot['garments'],
  outfits: data.outfits.map(({ id, name, notes, layers, updatedAt }) => ({ id, name, notes, garmentIds: layers.map(layer => layer.garmentId), updatedAt })),
  wears: data.wears.map(({ date, outfitId, garments }) => ({ date, outfitId, garmentIds: garments.map(item => item.id) })) as WardrobeSnapshot['wears'],
  wishlist: data.wishlist.map(({ id, name, category, priceMinor, currency, priority, url, notes, status }) => ({ id, name, category, priceMinor, currency, priority, url, notes, status })),
  totals: { garments: data.garments.length, outfits: data.outfits.length, wears: data.wears.length, wishlist: data.wishlist.length },
}
/** Same as conversationHistory in frontend/src/modules/wardrobe/agentClient.ts (the backend can't import frontend code). */
function conversationHistory(messages: WardrobeChatMessage[]): WardrobeChatRequest['history'] {
  return messages.slice(-20).map(message => ({ role: message.role, content: (message.text + (message.reply?.actions.length ? '\nКарточки платформы: ' + JSON.stringify(message.reply.actions.map(action => ({ ...action, result: message.results?.[action.id] ?? { status: 'not_applied' } }))) : '')).slice(0, 6000) }))
}
const byId = new Map(snapshot.garments.map(item => [item.id, item]))
const today = new Date().toISOString().slice(0, 10)
const base: Omit<WardrobeChatRequest, 'message' | 'history'> = {
  snapshot, today, allowTrends: false, trendTopic: 'мода и одежда', currentImageIds: [], attachments: [],
  dayContext: { city: 'Москва', weather: 'сегодня: −5…−1°, снег, ветер 6 м/с; завтра: −3…0°, облачно', events: [] },
}

const has = (ids: string[], test: (item: Garment) => boolean) => ids.some(id => { const item = byId.get(id); return item ? test(item as Garment) : false })
const lastOutfit = (reply: WardrobeAgentReply) => [...reply.actions].reverse().find(action => action.kind === 'outfit') as Extract<WardrobeAgentReply['actions'][number], { kind: 'outfit' }> | undefined
const isJeans = (item: Garment) => /джинс/i.test(item.name)

type Check = (reply: WardrobeAgentReply, previous: WardrobeAgentReply[]) => string | null
type Turn = { say: string; check: Check }
const outfitCheck = (test?: (ids: string[], previous: WardrobeAgentReply[]) => string | null): Check => (reply, previous) => {
  const outfit = lastOutfit(reply)
  if (!outfit) return 'нет новой карточки образа'
  if (outfit.garmentIds.some(id => !byId.has(id))) return 'в карточке несуществующие ID'
  const categories = outfit.garmentIds.map(id => byId.get(id)!.category)
  if (!categories.includes('bottoms') || !categories.includes('tops')) return `в образе нет верха или низа: ${categories.join(',')}`
  if (categories.filter(category => category === 'bottoms').length > 1) return 'два низа в одном образе'
  return test?.(outfit.garmentIds, previous) ?? null
}
const keepsRest = (ids: string[], previous: WardrobeAgentReply[], replaced: string) => {
  const before = previous.map(lastOutfit).filter(Boolean).at(-1)
  if (!before) return null
  const kept = before.garmentIds.filter(id => byId.get(id)!.category !== replaced)
  const lost = kept.filter(id => !ids.includes(id))
  return lost.length > 1 ? `потерял вещи прошлого образа: ${lost.map(id => byId.get(id)!.name).join(', ')}` : null
}

const scenarios: { name: string; turns: Turn[] }[] = [
  { name: 'трендовая покупка с фото', turns: [
    { say: 'найди трендовую вещь, которой нет в моём гардеробе', check: reply =>
      reply.actions.some(a => a.kind === 'product' && a.imageId && a.source.publishedAt && a.draft.url) ? null : 'нет товара с фото и датированным источником' },
    { say: 'добавь первую в желания', check: (reply, previous) => {
      const first = previous[0]?.actions.find(a => a.kind === 'product')
      return first && reply.actions.some(a => a.kind === 'purchase' && a.imageId === first.imageId && a.draft.url === first.draft.url && a.draft.priceMinor === first.draft.priceMinor) ? null : 'нет предложения с фото первого товара'
    } },
  ] },
  { name: 'замена низа на чёрные джинсы', turns: [
    { say: 'Собери мне образ на сегодня', check: outfitCheck((ids) => has(ids, item => item.category === 'outerwear') ? null : 'в мороз без верхней одежды') },
    { say: 'я хочу больше с зеленым акцентом', check: outfitCheck(ids => has(ids, item => item.color === 'green') ? null : 'нет зелёной вещи') },
    { say: 'я хочу черные джинсы тут', check: outfitCheck((ids, previous) => has(ids, item => item.color === 'black' && item.category === 'bottoms' && isJeans(item)) ? keepsRest(ids, previous, 'bottoms') : 'нет чёрных джинсов') },
  ] },
  { name: 'замена куртки', turns: [
    { say: 'что надеть сегодня на учёбу?', check: outfitCheck() },
    { say: 'давай вместо этой куртки что-нибудь светлое', check: outfitCheck((ids, previous) => {
      const before = previous.map(lastOutfit).filter(Boolean).at(-1)?.garmentIds.find(id => byId.get(id)!.category === 'outerwear')
      const now = ids.find(id => byId.get(id)!.category === 'outerwear')
      if (!now || now === before) return 'верхняя одежда не поменялась'
      return ['beige', 'white', 'grey'].includes(byId.get(now)!.color) ? keepsRest(ids, previous, 'outerwear') : 'куртка не светлая'
    }) },
    { say: 'а свитер замени на худи', check: outfitCheck((ids, previous) => has(ids, item => /худи/i.test(item.name)) ? keepsRest(ids, previous, 'tops') : 'нет худи') },
  ] },
  { name: 'вопросы о наличии', turns: [
    { say: 'есть ли у меня зелёные джинсы?', check: reply => /нет\b.*зел[её]н.*джинс|не наш[её]л/i.test(reply.text) || !/зел[её]н/i.test(reply.text) ? 'не нашёл зелёные джинсы' : null },
    { say: 'а какие у меня есть худи?', check: reply => (reply.text.match(/худи/gi)?.length ?? 0) >= 3 ? null : 'перечислил мало худи' },
  ] },
  { name: 'образ с заданной вещью', turns: [
    { say: 'хочу надеть белые широкие джинсы, подбери к ним', check: outfitCheck(ids => has(ids, item => item.color === 'white' && item.category === 'bottoms') ? null : 'нет белых джинсов') },
    { say: 'а сверху что-нибудь потеплее', check: outfitCheck(ids => has(ids, item => item.color === 'white' && item.category === 'bottoms') ? (has(ids, item => item.category === 'outerwear') ? null : 'нет верхней одежды') : 'потерял белые джинсы') },
  ] },
  { name: 'статистика и желания', turns: [
    { say: 'что я давно не надевал?', check: reply => /не (носил|надевал)|ни разу/i.test(reply.text) ? null : 'не ответил про неношеные вещи' },
    { say: 'добавь в желания белые кожаные кеды до 8000 рублей', check: reply => reply.actions.some(action => action.kind === 'purchase') ? null : 'нет карточки покупки' },
  ] },
  { name: 'свидание', turns: [
    { say: 'что надеть на свидание вечером в ресторан?', check: outfitCheck() },
    { say: 'только без чёрного верха', check: outfitCheck(ids => has(ids, item => item.category === 'tops' && item.color === 'black') ? 'чёрный верх остался' : null) },
  ] },
]

/** Problems that make any reply bad regardless of the scenario. */
function generic(reply: WardrobeAgentReply): string[] {
  const problems: string[] = []
  if (reply.status !== 'completed') problems.push(`статус ${reply.status}`)
  if (/(подготовил|карточк[ау] (образа )?(уже )?(готова|выше|подготовлен))/i.test(reply.text) && !reply.actions.length && !/(не подготовил|не смог)/i.test(reply.text)) problems.push('говорит о карточке, но не создал её')
  if (/снимк|я видел \d+|поиск (снова )?(работает|не работает)|не вижу (прошл|предыдущ)|wardrobe_|garment|\bsb-\d/i.test(reply.text)) problems.push('служебные подробности в ответе')
  if (/сейчас (посмотрю|подберу|проверю)|дайте минуту/i.test(reply.text)) problems.push('ответ-обещание')
  if (reply.trace.length > 7) problems.push(`слишком много шагов: ${reply.trace.length}`)
  return problems
}

const filter = process.argv.slice(2).find(arg => !arg.startsWith('--') && !/^\d+$/.test(arg))
const repeatIndex = process.argv.indexOf('--repeat')
const repeat = repeatIndex > 0 ? Number(process.argv[repeatIndex + 1]) : 1
const selected = scenarios.filter(item => !filter || item.name.includes(filter))
let turnsTotal = 0, turnsPassed = 0

let cost = 0
let unknownCosts = 0
const ledger = new DatabaseSync(':memory:')
const web = new OpenRouterWebSearch(key!, ledger, new PublicSearch(undefined, process.env.TREND_SEARXNG_URL), process.env.RESEARCH_WEB_MODEL || undefined)
async function runScenario(scenario: typeof scenarios[number], attempt: number) {
  const shop = scenario.name === 'трендовая покупка с фото'
  const store = new WardrobeStore()
  const trends = new TrendResearchService()
  const products = new ProductResearch(web, { save: (card, image) => store.saveProduct(card, image), get: id => store.product(id) })
  const service = new WardrobeAgentService(new OpenRouterPlanner(key!, modelName), (input, signal) => trends.search(input, { signal }), undefined, undefined, products)
  const messages: WardrobeChatMessage[] = []
  const replies: WardrobeAgentReply[] = []
  const lines: string[] = []
  for (const turn of scenario.turns) {
    if (cost > 0.27) throw new Error('Достигнут бюджет оценки')
    const attachments = replies.flatMap(reply => reply.actions.flatMap(a => a.kind === 'product' && a.imageId ? [{ id: a.imageId, name: a.draft.name, processing: 'original' as const }] : []))
    const reply = await service.chat({ ...base, allowTrends: shop, attachments, message: turn.say, history: conversationHistory(messages) }, undefined, undefined, async () => ({ ok: false, error: 'Недоступно в проверке' }))
    const problems = [turn.check(reply, replies), ...generic(reply)].filter(Boolean) as string[]
    if (reply.metrics?.costUsd == null) unknownCosts++
    else cost += reply.metrics.costUsd
    for (const card of reply.actions) if (card.kind === 'product') {
      const image = card.imageId ? store.productImage(card.imageId) : undefined
      const metadata = image && await sharp(Buffer.from(image.bytes)).metadata()
      if (!metadata?.width || !metadata.height) problems.push('фото не декодируется')
      lines.push(`      товар «${card.draft.name}» · ${card.shop} · ${metadata?.width}×${metadata?.height} · ${card.draft.url} · ${card.source.url}`)
    }
    turnsTotal++
    if (!problems.length) turnsPassed++
    const outfit = lastOutfit(reply)
    lines.push(`  ${problems.length ? '✗' : '✓'} «${turn.say}» → ${reply.trace.map(step => `${step.tool.replace('wardrobe_', '')}${step.status === 'error' ? '!' : ''}${step.tool === 'wardrobe_search' ? `(${step.summary})` : ''}`).join(' → ')}`)
    if (outfit) lines.push(`      образ «${outfit.name}»: ${outfit.garmentIds.map(id => byId.get(id)?.name ?? id).join(' + ')}`)
    if (problems.length) lines.push(`      ПРОБЛЕМЫ: ${problems.join('; ')}`, `      ответ: ${reply.text.replace(/\s+/g, ' ').slice(0, 400)}`)
    const user: WardrobeChatMessage = { id: crypto.randomUUID(), role: 'user', text: turn.say, createdAt: new Date().toISOString() }
    messages.push(user, { id: crypto.randomUUID(), role: 'assistant', text: reply.text, reply, createdAt: new Date().toISOString() })
    replies.push(reply)
  }
  service.close(); store.close(); trends.close()
  return `${scenario.name}${repeat > 1 ? ` #${attempt + 1}` : ''}\n${lines.join('\n')}`
}

const runs = selected.flatMap(scenario => Array.from({ length: repeat }, (_, attempt) => () => runScenario(scenario, attempt)))
const results: string[] = []
for (let index = 0; index < runs.length; index += 4) results.push(...await Promise.all(runs.slice(index, index + 4).map(run => run().catch(error => `ОШИБКА: ${error instanceof Error ? error.message : error}`))))
console.log(results.join('\n\n'))
console.log(`\nМодель ${modelName}: ${turnsPassed}/${turnsTotal} ходов без проблем`)

ledger.close()
console.log(`Стоимость USD ${cost.toFixed(6)}; ходов с неизвестной стоимостью: ${unknownCosts}`)
if (turnsPassed !== turnsTotal || turnsTotal !== selected.reduce((n, s) => n + s.turns.length * repeat, 0)) process.exitCode = 1
